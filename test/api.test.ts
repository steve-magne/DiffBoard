import { afterAll, describe, expect, it } from 'vitest';
import { analyzeApi } from '../src/analyzers/api.js';
import { extractEndpoints, normalizePath } from '../src/analyzers/api/endpoints.js';
import { diffGraphql } from '../src/analyzers/api/graphql.js';
import { diffOpenApi, parseOpenApi } from '../src/analyzers/api/openapi.js';
import { diffProto } from '../src/analyzers/api/protobuf.js';
import { isCompatibleSignature, signatureNote } from '../src/analyzers/api/signature.js';
import { extractExports } from '../src/graph/symbols.js';
import { cleanup, makeContext } from './helpers.js';

afterAll(cleanup);

const lines = (...l: string[]) => l.join('\n') + '\n';
const oa = (yaml: string) => parseOpenApi('openapi.yaml', yaml);
const byTarget = (changes: { target: string }[], target: string) => changes.filter((c) => c.target === target);

// ───────────────────────────── OpenAPI ─────────────────────────────

const ORDERS = lines(
  'openapi: 3.0.3',
  'info: { title: Shop, version: 1.0.0 }',
  'security: [{ bearer: [] }]',
  'paths:',
  '  /orders:',
  '    get:',
  '      parameters:',
  '        - { name: page, in: query, schema: { type: integer } }',
  '      responses:',
  '        "200":',
  '          description: OK',
  '          content:',
  '            application/json:',
  '              schema: { type: array, items: { $ref: "#/components/schemas/Order" } }',
  '        "404": { description: Absent }',
  '    post:',
  '      requestBody:',
  '        content:',
  '          application/json:',
  '            schema: { $ref: "#/components/schemas/OrderInput" }',
  '      responses: { "201": { description: Créée } }',
  '  /orders/{id}:',
  '    delete:',
  '      parameters: [{ name: id, in: path, required: true, schema: { type: string } }]',
  '      responses: { "204": { description: Supprimée } }',
  'components:',
  '  schemas:',
  '    Order:',
  '      type: object',
  '      required: [id, status]',
  '      properties:',
  '        id: { type: string }',
  '        total: { type: integer }',
  '        status: { type: string, enum: [draft, paid, shipped] }',
  '        parent: { $ref: "#/components/schemas/Order" }',
  '    OrderInput:',
  '      type: object',
  '      required: [productId]',
  '      properties:',
  '        productId: { type: string }',
  '        mode: { type: string, enum: [card, transfer, cash] }',
);

describe('diffOpenApi', () => {
  it('ne signale rien entre deux versions identiques (et résiste aux $ref cycliques)', () => {
    expect(diffOpenApi(oa(ORDERS), oa(ORDERS)).changes).toEqual([]);
  });

  it('classe les changements cassants selon le sens requête / réponse', () => {
    const head = ORDERS.replace('version: 1.0.0', 'version: 1.1.0')
      .replace('      required: [productId]', '      required: [productId, currency]')
      .replace('        mode: { type: string, enum: [card, transfer, cash] }', '        mode: { type: string, enum: [card, transfer] }\n        currency: { type: string }')
      .replace('        total: { type: integer }\n', '')
      .replace('        id: { type: string }', '        id: { type: integer }')
      .replace('        "404": { description: Absent }\n', '')
      .replace("        - { name: page, in: query, schema: { type: integer } }", "        - { name: page, in: query, schema: { type: integer } }\n        - { name: tenant, in: header, required: true, schema: { type: string } }")
      .replace(/  \/orders\/\{id\}:[\s\S]*?"204": \{ description: Supprimée \} \}\n/, '');
    const { changes, version } = diffOpenApi(oa(ORDERS), oa(head));
    expect(version).toEqual({ base: '1.0.0', head: '1.1.0' });

    const breaking = changes.filter((c) => c.breaking).map((c) => c.target);
    expect(breaking).toEqual(
      expect.arrayContaining([
        'GET /orders · header.tenant', // paramètre obligatoire ajouté
        'GET /orders · réponse 200[].id', // type changé
        'GET /orders · réponse 200[].total', // propriété retirée de la réponse
        'POST /orders · body.currency', // champ obligatoire ajouté à la requête
        'POST /orders · body.mode', // énumération réduite côté requête
        'DELETE /orders/{id}', // opération retirée
      ]),
    );
    // Code d'erreur retiré : signalé mais non cassant ; code 2xx retiré : cassant.
    expect(byTarget(changes, 'GET /orders · réponse 404')).toMatchObject([{ kind: 'removed', breaking: false }]);
    // Une énumération réduite en réponse n'est pas cassante pour le client.
    expect(changes.find((c) => c.target === 'GET /orders · réponse 200[].status')).toBeUndefined();
  });

  it('suit les ajouts non cassants et la sécurité', () => {
    const head = ORDERS.replace('security: [{ bearer: [] }]', 'security: []').replace(
      '        productId: { type: string }',
      '        productId: { type: string }\n        note: { type: string }',
    );
    const { changes } = diffOpenApi(oa(ORDERS), oa(head));
    expect(byTarget(changes, 'POST /orders · body.note')).toMatchObject([{ kind: 'added', breaking: false }]);
    // Retirer l'authentification n'est pas cassant pour les clients… mais apparaît dans le diff.
    expect(byTarget(changes, 'GET /orders · sécurité')).toMatchObject([{ kind: 'modified', breaking: false, detail: 'Sécurité : bearer → aucune' }]);
  });

  it('lit Swagger 2 (paramètre body, definitions) et le JSON', () => {
    const swagger = (required: string[]) =>
      JSON.stringify({
        swagger: '2.0',
        info: { title: 'x', version: '1' },
        paths: { '/users': { post: { parameters: [{ in: 'body', name: 'body', schema: { $ref: '#/definitions/User' } }], responses: { 200: { description: 'ok' } } } } },
        definitions: { User: { type: 'object', required, properties: { name: { type: 'string' }, email: { type: 'string' } } } },
      });
    const a = parseOpenApi('api/swagger.json', swagger(['name']));
    const b = parseOpenApi('api/swagger.json', swagger(['name', 'email']));
    expect(diffOpenApi(a, b).changes).toMatchObject([{ target: 'POST /users · body.email', detail: 'Propriété devenue obligatoire', breaking: true }]);
  });

  it('apparie les chemins malgré un paramètre renommé', () => {
    const head = ORDERS.replaceAll('/orders/{id}', '/orders/{orderId}').replace('name: id, in: path', 'name: orderId, in: path');
    expect(diffOpenApi(oa(ORDERS), oa(head)).changes).toMatchObject([{ target: 'DELETE /orders/{orderId}', kind: 'modified', breaking: false }]);
  });

  it('ignore un document qui n’est pas un contrat ou qui est invalide', () => {
    expect(parseOpenApi('ci.yml', 'name: CI\non: push\n')).toBeUndefined();
    expect(parseOpenApi('openapi.yaml', 'openapi: 3.0.0\npaths: [unclosed\n')).toBeUndefined();
  });

  it('un même $ref face à des schémas inline différents est comparé à chaque opération', () => {
    const doc = (get: string, show: string) =>
      oa(
        lines(
          'openapi: 3.0.3',
          'paths:',
          '  /orders:',
          `    get: { responses: { "200": { content: { application/json: { schema: ${get} } } } } }`,
          '  /orders/{id}:',
          `    get: { responses: { "200": { content: { application/json: { schema: ${show} } } } } }`,
          'components:',
          '  schemas:',
          '    Order: { type: object, properties: { id: { type: string } } }',
        ),
      );
    const ref = '{ $ref: "#/components/schemas/Order" }';
    // Base : deux schémas inline ; head : le schéma partagé Order, sans `total`.
    const before = doc('{ type: object, properties: { id: { type: string } } }', '{ type: object, properties: { id: { type: string }, total: { type: integer } } }');
    const changes = diffOpenApi(before, doc(ref, ref)).changes;
    expect(byTarget(changes, 'GET /orders/{id} · réponse 200.total')).toMatchObject([{ kind: 'removed', breaking: true }]);
  });
});

// ───────────────────────────── GraphQL / Protobuf ─────────────────────────────

describe('diffGraphql', () => {
  const before = lines(
    '"""Un utilisateur"""',
    'type User { id: ID! name: String email: String! role: Role }',
    'enum Role { ADMIN USER GUEST }',
    'input UserFilter { name: String }',
    'type Query {',
    '  user(id: ID!): User',
    '  users(filter: UserFilter, first: Int = 10): [User!]!',
    '}',
  );

  it('détecte les ruptures et laisse passer les ajouts compatibles', () => {
    const after = lines(
      'type User { id: ID! name: String! role: Role avatar: String }',
      'enum Role { ADMIN USER SUPERADMIN }',
      'input UserFilter { name: String, active: Boolean! }',
      'type Query {',
      '  user(id: ID!, tenant: String!): User',
      '  users(filter: UserFilter, first: Int = 10, after: String): [User!]!',
      '}',
      'type Mutation { deleteUser(id: ID!): Boolean }',
    );
    const changes = diffGraphql(before, after);
    const breaking = changes.filter((c) => c.breaking).map((c) => c.target).sort();
    expect(breaking).toEqual(['Query.user(tenant)', 'Role.GUEST', 'User.email', 'UserFilter.active']);
    // name: String → String! en sortie : plus strict pour le serveur, sans risque pour le client.
    expect(byTarget(changes, 'User.name')).toMatchObject([{ kind: 'modified', breaking: false }]);
    expect(byTarget(changes, 'type Mutation')).toMatchObject([{ kind: 'added', breaking: false }]);
    expect(byTarget(changes, 'Query.users(after)')).toMatchObject([{ kind: 'added', breaking: false }]);
  });

  it('ne voit aucun changement quand seuls commentaires et descriptions bougent', () => {
    expect(diffGraphql(before, before.replace('Un utilisateur', 'Un compte') + '# fin\n')).toEqual([]);
  });
});

describe('diffProto', () => {
  const before = lines(
    'syntax = "proto3";',
    'message Order {',
    '  string id = 1;',
    '  int64 total = 2;',
    '  // commentaire',
    '  string note = 3;',
    '  repeated Item items = 4;',
    '  message Item { string sku = 1; }',
    '}',
    'enum Status { UNKNOWN = 0; PAID = 1; }',
    'service Orders {',
    '  rpc Get (GetRequest) returns (Order);',
    '  rpc Cancel (CancelRequest) returns (Order);',
    '}',
  );

  it('raisonne sur les numéros de champs', () => {
    const after = lines(
      'syntax = "proto3";',
      'message Order {',
      '  string id = 1;',
      '  string total = 2;',
      '  reserved 3;',
      '  repeated Item items = 4;',
      '  string currency = 5;',
      '  message Item { string reference = 1; }',
      '}',
      'enum Status { UNKNOWN = 0; }',
      'service Orders {',
      '  rpc Get (GetRequest) returns (stream Order);',
      '}',
    );
    const changes = diffProto(before, after);
    expect(changes.filter((c) => c.breaking).map((c) => c.target).sort()).toEqual(['Order.total', 'Orders.Cancel', 'Orders.Get', 'Status.PAID']);
    expect(byTarget(changes, 'Order.note')).toMatchObject([{ kind: 'removed', breaking: false }]); // numéro réservé
    expect(byTarget(changes, 'Order.currency')).toMatchObject([{ kind: 'added', breaking: false }]);
    expect(byTarget(changes, 'Order.Item.reference')).toMatchObject([{ kind: 'modified', breaking: false }]); // renommage
  });

  it('signale un champ retiré sans réserver son numéro', () => {
    const changes = diffProto(before, before.replace('  string note = 3;\n', ''));
    expect(changes).toMatchObject([{ target: 'Order.note', kind: 'removed', breaking: true }]);
  });
});

// ───────────────────────────── Endpoints ─────────────────────────────

const eps = (file: string, text: string) => extractEndpoints(file, text).map((e) => `${e.method} ${e.path} [${e.framework}] L${e.line}`);

describe('extractEndpoints', () => {
  it('normalise les syntaxes de paramètres', () => {
    expect(normalizePath('users/:id/posts/<int:post_id>/*rest')).toBe('/users/{id}/posts/{post_id}/{rest}');
    expect(normalizePath('/a//b/{id:[0-9]+}')).toBe('/a/b/{id}');
  });

  it('Express / Koa : ignore les clients HTTP et le code commenté', () => {
    const text = lines(
      "import express from 'express';",
      'const router = express.Router();',
      "router.get('/orders/:id', handler);",
      "// router.delete('/orders/:id', handler);",
      "app.post(`/orders`, create);",
      "const res = await axios.get('/api/orders');",
      "cache.get('/key');",
      "searchParams.get('user');",
    );
    expect(eps('src/routes.ts', text)).toEqual(['GET /orders/{id} [Express] L3', 'POST /orders [Express] L5']);
  });

  it('NestJS : préfixe du contrôleur', () => {
    const text = lines(
      "@Controller('orders')",
      'export class OrdersController {',
      "  @Get(':id')",
      '  find() {}',
      '  @Post()',
      '  create() {}',
      '}',
    );
    expect(eps('src/orders.controller.ts', text)).toEqual(['GET /orders/{id} [NestJS] L3', 'POST /orders [NestJS] L5']);
  });

  it('Next.js : chemin déduit du dossier (App Router et Pages Router)', () => {
    expect(eps('src/app/(shop)/api/orders/[id]/route.ts', 'export async function GET() {}\nexport const DELETE = handler;\n')).toEqual([
      'GET /api/orders/{id} [Next.js] L1',
      'DELETE /api/orders/{id} [Next.js] L2',
    ]);
    expect(eps('app/api/route.ts', 'const h = () => 1;\nexport { h as GET, h as POST };\n')).toEqual(['GET /api [Next.js] L2', 'POST /api [Next.js] L2']);
    expect(eps('pages/api/users/index.ts', 'export default function handler(req, res) {}\n')).toEqual(['* /api/users [Next.js] L1']);
  });

  it('Flask, FastAPI et Django (préfixes de routeurs compris)', () => {
    const flask = lines(
      'from flask import Blueprint',
      "bp = Blueprint('orders', __name__, url_prefix='/orders')",
      "@bp.route('/<int:id>', methods=['GET', 'DELETE'])",
      'def one(id): ...',
      "# @bp.post('/old')",
    );
    expect(eps('app/orders.py', flask)).toEqual(['DELETE /orders/{id} [Flask] L3', 'GET /orders/{id} [Flask] L3']);
    const fastapi = lines('from fastapi import APIRouter', 'router = APIRouter(prefix="/items")', '@router.post("/", status_code=201)', 'async def create(): ...');
    expect(eps('app/items.py', fastapi)).toEqual(['POST /items [FastAPI] L3']);
    const django = lines('from django.urls import path, include', 'urlpatterns = [', "    path('orders/<int:pk>/', views.detail),", "    path('api/', include('api.urls')),", "    re_path(r'^legacy/(?P<slug>[\\w-]+)/$', views.legacy),", ']');
    expect(eps('shop/urls.py', django)).toEqual(['* /orders/{pk}/ [Django] L3', '* /legacy/{slug}/ [Django] L5']);
  });

  it('Spring : @RequestMapping de classe + mappings de méthode', () => {
    const text = lines(
      '@RestController',
      '@RequestMapping("/api/orders")',
      '@CrossOrigin(origins = "*")',
      'public class OrderController {',
      '  @GetMapping("/{id}")',
      '  public Order get(@PathVariable String id) { return null; }',
      '  @RequestMapping(value = "/sync", method = RequestMethod.POST)',
      '  public void sync() {}',
      '  @DeleteMapping',
      '  public void purge() {}',
      '}',
    );
    expect(eps('src/main/java/OrderController.java', text)).toEqual([
      'GET /api/orders/{id} [Spring] L5',
      'POST /api/orders/sync [Spring] L7',
      'DELETE /api/orders [Spring] L9',
    ]);
  });

  it('Rails : resources, namespace et routes simples', () => {
    const text = lines(
      'Rails.application.routes.draw do',
      '  root "home#index"',
      '  namespace :api do',
      '    resources :orders, only: [:index, :show] do',
      '      resources :items, only: :create',
      '    end',
      "    get 'health', to: 'status#show'",
      '  end',
      '  resource :profile, except: [:destroy, :new, :edit]',
      'end',
    );
    expect(eps('config/routes.rb', text)).toEqual([
      'GET / [Rails] L2',
      'GET /api/orders [Rails] L4',
      'GET /api/orders/{id} [Rails] L4',
      'POST /api/orders/{order_id}/items [Rails] L5',
      'GET /api/health [Rails] L7',
      'GET /profile [Rails] L9',
      'PATCH /profile [Rails] L9',
      'POST /profile [Rails] L9',
    ]);
  });

  it('Go : net/http 1.22, Gin avec groupes, chi', () => {
    const gin = lines('import "github.com/gin-gonic/gin"', 'func main() {', '  r := gin.Default()', '  v1 := r.Group("/v1")', '  v1.GET("/orders/:id", get)', '  r.POST("/login", login)', '}');
    expect(eps('main.go', gin)).toEqual(['GET /v1/orders/{id} [Gin] L5', 'POST /login [Gin] L6']);
    const std = lines('mux.HandleFunc("GET /orders/{id}", get)', 'http.HandleFunc("/health", health)', 'resp, _ := http.Get("/x")');
    expect(eps('server.go', std)).toEqual(['GET /orders/{id} [net/http] L1', '* /health [net/http] L2']);
    expect(eps('router.go', 'import "github.com/go-chi/chi/v5"\nr.Get("/users/{id}", get)\nos.Getenv("PORT")\n')).toEqual(['GET /users/{id} [chi] L2']);
  });

  it('ne plante jamais sur une entrée inattendue', () => {
    expect(extractEndpoints('a.ts', undefined)).toEqual([]);
    expect(extractEndpoints('a.rb', "get '/x'")).toEqual([]); // hors fichier de routes Rails
    expect(extractEndpoints('weird.ts', '@Controller(\n`'.repeat(50))).toEqual([]);
  });
});

// ───────────────────────────── Signatures ─────────────────────────────

describe('isCompatibleSignature', () => {
  const ts = (a: string, b: string, kind = 'function') => isCompatibleSignature(kind, 'typescript', a, b);
  it.each([
    ['export function f(a: string)', 'export function f(a: string, b?: number)', true],
    ['export function f(a: string)', 'export function f(a: string, b = 1, ...rest: string[])', true],
    ['export function f({ a }: { a: string })', 'export function f({ a, b }: { a: string; b?: number })', true],
    ['export function f(a: string)', 'export function f(a: string, b: number)', false],
    ['export function f(a: string, c?: string)', 'export function f(a: string, b = 1, c?: string)', false], // décalage positionnel
    ['export function f({ a }: { a: string })', 'export function f({ a, b }: { a: string; b: number })', false],
    ['export function f(a: string)', 'export async function f(a: string)', false],
    ['export function f(a: string): string', 'export function f(a: string): string | undefined', false],
    ['export function f(a: string)', 'export function f(a: number)', false],
  ])('%s → %s', (a, b, expected) => {
    expect(ts(a, b)).toBe(expected);
  });

  it('Python : un paramètre sans valeur par défaut est obligatoire', () => {
    expect(isCompatibleSignature('def', 'python', 'def f(a):', 'def f(a, b=None, *args, **kw):')).toBe(true);
    expect(isCompatibleSignature('def', 'python', 'def f(a):', 'def f(a, b):')).toBe(false);
  });

  it('ne conclut pas pour les déclarations non fonctionnelles', () => {
    expect(ts('export const A = 1', 'export const A = 2', 'const')).toBe(false);
  });
});

describe('signatureNote', () => {
  it.each([
    ['f', 'src/a.ts', 'export function f(a: string)', 'export async function f(a: string)', 'devient asynchrone : les appelants reçoivent désormais une Promise à attendre (await)'],
    ['f', 'src/a.ts', 'export const f = (a: string) =>', 'export const f = async (a: string) =>', 'devient asynchrone : les appelants reçoivent désormais une Promise à attendre (await)'],
    ['Card', 'ui/Card.tsx', 'export function Card({ a }: P)', 'export async function Card({ a }: P)', 'devient un composant asynchrone (Server Component) : il ne peut plus être rendu depuis un composant client'],
    ['f', 'src/a.ts', 'export async function f()', 'export function f()', 'n’est plus asynchrone : vérifiez les appelants qui enchaînent .then() ou .catch()'],
    ['f', 'src/a.ts', 'export function f(a: string)', 'export function f(a: string, b: number)', 'paramètres modifiés : vérifiez les arguments passés par les appelants'],
    ['f', 'src/a.ts', 'export function f(a: string): string', 'export function f(a: string): number', 'type de retour modifié'],
  ])('%s (%s) : %s → %s', (name, file, before, after, expected) => {
    expect(signatureNote(name, file, before, after)).toBe(expected);
  });

  it('se tait quand rien de précis ne se lit', () => {
    // `async` dans un paramètre ne rend pas la fonction asynchrone.
    expect(signatureNote('f', 'src/a.ts', 'export function f(a: string)', 'export function f(a: string, cb = async () => 1)')).toMatch(/^paramètres modifiés/);
    expect(signatureNote('f', 'src/a.ts', 'export function f()', 'export function f()')).toBeUndefined();
    expect(signatureNote('A', 'src/a.ts', 'export const A = 1', 'export const A = 2')).toBeUndefined();
    expect(signatureNote('f', 'src/a.ts', undefined, 'export function f()')).toBeUndefined();
    expect(signatureNote('f', 'src/a.ts', 'export function f(a: string): string', 'export function g(a: number): number')).toBeUndefined();
  });
});

// ───────────────────────────── analyzeApi (dépôts réels) ─────────────────────────────

const SPEC = (extra = '', required = '[productId]') =>
  lines(
    'openapi: 3.0.3',
    'info: { title: Shop, version: 1.0.0 }',
    'paths:',
    '  /orders:',
    '    post:',
    '      requestBody: { content: { application/json: { schema: { $ref: "#/components/schemas/OrderInput" } } } }',
    '      responses: { "201": { description: OK } }',
    '  /orders/{id}:',
    '    get: { responses: { "200": { description: OK } } }',
    extra,
    'components:',
    '  schemas:',
    '    OrderInput:',
    '      type: object',
    `      required: ${required}`,
    '      properties: { productId: { type: string }, currency: { type: string } }',
  );

describe('analyzeApi', () => {
  it('contrat, endpoints et constats sur une PR réaliste', async () => {
    const ctx = makeContext(
      {
        'openapi.yaml': SPEC(),
        'app/api/orders/route.ts': lines('export async function POST(req: Request) {', '  return Response.json({});', '}'),
        'app/api/orders/[id]/route.ts': lines('export async function GET() {', '  return Response.json({});', '}'),
        'app/api/legacy/route.ts': lines('export async function GET() {', '  return new Response("x");', '}'),
      },
      {
        'openapi.yaml': SPEC('', '[productId, currency]'),
        'app/api/orders/route.ts': lines('export async function POST(req: Request) {', '  const body = await req.json();', '  return Response.json(body);', '}'),
        'app/api/orders/[id]/route.ts': null,
        'app/api/orders/[orderId]/route.ts': lines('export async function GET() {', '  return Response.json({});', '}'),
        'app/api/legacy/route.ts': null,
        'app/api/coupons/route.ts': lines('export async function PUT() {', '  return Response.json({});', '}'),
      },
    );
    const api = await analyzeApi(ctx);

    expect(api.specs).toMatchObject([{ file: 'openapi.yaml', format: 'openapi', status: 'modified', changes: [{ target: 'POST /orders · body.currency', breaking: true }] }]);
    expect(api.endpoints.map((e) => [e.method, e.path, e.status, e.documented, e.movedFrom])).toEqual([
      ['PUT', '/api/coupons', 'added', false, undefined],
      ['GET', '/api/legacy', 'removed', false, undefined],
      ['POST', '/api/orders', 'modified', true, undefined],
      // `[id]` → `[orderId]` : simple renommage de dossier, l'endpoint reste le même pour les clients.
    ]);

    const ids = api.findings.map((f) => `${f.severity} ${f.id}`);
    expect(ids).toEqual([
      'critical api.breaking:openapi.yaml',
      'warning api.endpoint-removed:app/api/legacy/route.ts',
      'info api.undocumented',
    ]);
    const breaking = api.findings[0];
    expect(breaking.detail).toContain('POST /orders · body.currency');
    expect(breaking.detail).toContain('sans montée majeure');
    // Les handlers de route sont des endpoints, pas de l'API publique.
    expect(api.publicApi).toEqual([]);
  });

  it('signale un contrat OpenAPI non mis à jour et un retrait encore documenté', async () => {
    const ctx = makeContext(
      {
        'docs/openapi.yaml': SPEC(),
        'src/server.ts': lines("import express from 'express';", 'const app = express();', "app.post('/api/orders', (req, res) => {", '  res.json({});', '});', "app.get('/api/orders/:id', (req, res) => res.json({}));"),
      },
      {
        'src/server.ts': lines("import express from 'express';", 'const app = express();', "app.post('/api/orders', (req, res) => {", '  res.status(201).json(req.body);', '});'),
      },
    );
    const api = await analyzeApi(ctx);
    expect(api.specs).toEqual([]);
    expect(api.endpoints.map((e) => `${e.method} ${e.path} ${e.status} ${e.documented}`)).toEqual(['POST /api/orders modified true', 'GET /api/orders/{id} removed true']);
    const removed = api.findings.find((f) => f.id === 'api.endpoint-removed:src/server.ts');
    expect(removed?.detail).toContain('docs/openapi.yaml le décrit encore');
    expect(api.findings.find((f) => f.id === 'api.spec-stale')).toMatchObject({ severity: 'info', file: 'src/server.ts', line: 3 });
  });

  it('export retiré encore utilisé (critique) et signature incompatible (attention)', async () => {
    const ctx = makeContext(
      {
        'src/pay.ts': lines('export function charge(amount: number) {}', 'export function refund(id: string) {}', 'export function quote(a: number) {}'),
        'src/checkout.ts': lines("import { charge, refund } from './pay';", 'charge(1); refund("x");'),
        'src/cart.ts': lines("import { quote } from './pay';", 'quote(1);'),
      },
      {
        'src/pay.ts': lines('export function charge(amount: number, currency: string) {}', 'export function quote(a: number, b = 0) {}'),
        'src/checkout.ts': lines("import { charge, refund } from './pay';", 'charge(1, "eur"); refund("x");'),
      },
    );
    const api = await analyzeApi(ctx);
    expect(api.publicApi.map((p) => [p.symbol, p.change, p.dependents, p.compatible, p.usedBy])).toEqual([
      ['refund', 'removed', 2, undefined, ['src/checkout.ts']],
      ['charge', 'modified', 2, false, ['src/checkout.ts']],
      ['quote', 'modified', 2, true, undefined],
    ]);
    expect(api.findings.map((f) => `${f.severity} ${f.id}`)).toEqual(['critical api.export-removed:src/pay.ts', 'warning api.signature:src/pay.ts']);
    expect(api.findings[0].title).toBe('Export « refund » retiré mais encore utilisé : src/pay.ts');
    expect(api.findings[1].line).toBe(1);
    // La nature du changement incompatible est expliquée au relecteur ; une signature compatible n'a pas de note.
    expect(api.publicApi.find((p) => p.symbol === 'charge')?.note).toBe('paramètres modifiés : vérifiez les arguments passés par les appelants');
    expect(api.publicApi.find((p) => p.symbol === 'quote')?.note).toBeUndefined();
    expect(api.findings[1].detail).toContain('charge — paramètres modifiés');
  });

  it('un reformatage (guillemets, espaces, virgule finale) ne modifie pas la signature', async () => {
    const ctx = makeContext(
      {
        'src/logo.tsx': lines("export default function Logo(props: React.ComponentProps<'svg'>) {}", "export function pick(a: string, b = 'x',) {}"),
        'src/nav.tsx': lines("import Logo, { pick } from './logo';", 'pick(Logo);'),
      },
      {
        'src/logo.tsx': lines('export default function Logo(props: React.ComponentProps<"svg">) {}', 'export function pick(', '  a : string,', '  b = "x",', ') {}'),
        'src/nav.tsx': lines("import Logo, { pick } from './logo';", 'pick(Logo);'),
      },
    );
    const api = await analyzeApi(ctx);
    expect(api.publicApi).toEqual([]);
    expect(api.findings).toEqual([]);
    // Un appel multiligne n'est pas une liste de paramètres : le corps n'entre pas dans la signature.
    const wrapped = (body: string) => lines('export const handler = wrap((req) => {', `  ${body}`, '});');
    expect(extractExports('src/h.ts', wrapped('return 1;'))[0].signature).toBe(extractExports('src/h.ts', wrapped('return 2;'))[0].signature);
  });

  it('méthode Go retirée : nom générique, avertissement et non critique', async () => {
    const before = lines('package users', 'func (m *UserModel) Update(data interface{}) error {', '}', 'func FindOne(id int) {}');
    expect(extractExports('users/models.go', before).map((s) => `${s.kind} ${s.name}`)).toEqual(['method Update', 'func FindOne']);
    const caller = lines('package articles', 'import "example.com/app/users"', 'func Save() { users.FindOne(1); db.Model(x).Update(y) }');
    const ctx = makeContext(
      { 'go.mod': 'module example.com/app\n', 'users/models.go': before, 'articles/models.go': caller },
      { 'go.mod': 'module example.com/app\n', 'users/models.go': lines('package users', 'func FindOne(id int) {}'), 'articles/models.go': caller },
    );
    const api = await analyzeApi(ctx);
    expect(api.findings.map((f) => `${f.severity} ${f.id}`)).toEqual(['warning api.method-removed:users/models.go']);
    expect(api.findings[0].title).toBe('Méthode retirée : Update (nom encore présent dans 1 fichier)');
  });

  it('GraphQL, Protobuf et contrat illisible', async () => {
    const ctx = makeContext(
      {
        'schema.graphql': 'type Query { me: User }\ntype User { id: ID! email: String }\n',
        'proto/orders.proto': 'syntax = "proto3";\nmessage Order { string id = 1; }\n',
        'openapi.json': JSON.stringify({ openapi: '3.0.0', info: { version: '1' }, paths: {} }),
      },
      {
        'schema.graphql': 'type Query { me: User }\ntype User { id: ID! }\n',
        'proto/orders.proto': 'syntax = "proto3";\nmessage Order { string id = 1; string note = 2; }\n',
        'openapi.json': '{ "openapi": "3.0.0", "paths": { ',
      },
    );
    const api = await analyzeApi(ctx);
    expect(api.specs.map((s) => [s.file, s.format, s.changes.length, !!s.error])).toEqual([
      ['openapi.json', 'openapi', 0, true],
      ['proto/orders.proto', 'protobuf', 1, false],
      ['schema.graphql', 'graphql', 1, false],
    ]);
    expect(api.findings.map((f) => `${f.severity} ${f.id}`)).toEqual(['critical api.breaking:schema.graphql', 'warning api.spec-invalid:openapi.json']);
  });

  it('docker-compose avec un service swagger, option openapi d’une config, dépendance swagger : pas des contrats', async () => {
    const compose = (node: string) => lines('services:', '  api:', `    image: node:${node}`, '  swagger:', '    image: swaggerapi/swagger-ui', '    environment:', '      SWAGGER_JSON: /spec/openapi.yaml');
    const ctx = makeContext(
      {
        'docker-compose.yml': compose('20'),
        'config/app.yml': lines('openapi:', '  enabled: true', 'port: 3000'),
        'package.json': JSON.stringify({ name: 'app', dependencies: { swagger: '0.7.5' } }, null, 2),
        'docs/openapi.yaml': SPEC(),
        'src/server.ts': lines("import express from 'express';", 'const app = express();', "app.post('/api/orders', (req, res) => {", '  res.json({});', '});'),
      },
      {
        'docker-compose.yml': compose('22'),
        'config/app.yml': lines('openapi:', '  enabled: false', 'port: 3000'),
        'package.json': JSON.stringify({ name: 'app', dependencies: { swagger: '0.7.6' } }, null, 2),
        'src/server.ts': lines("import express from 'express';", 'const app = express();', "app.post('/api/orders', (req, res) => {", '  res.status(201).json(req.body);', '});'),
      },
    );
    const api = await analyzeApi(ctx);
    expect(api.specs).toEqual([]);
    // Aucun contrat modifié : le contrat docs/openapi.yaml, lui, n'a pas suivi l'endpoint.
    expect(api.findings.map((f) => `${f.severity} ${f.id}`)).toEqual(['info api.spec-stale']);
  });

  it('la signature d’un export ne recopie jamais un secret', async () => {
    const stripe = ['sk', 'live', '51HxQabcdefghijklmnopqrstuv'].join('_');
    const gh = ['ghp', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('_');
    const api = await analyzeApi(
      makeContext(
        { 'src/keys.ts': 'export const STRIPE_KEY = process.env.STRIPE_KEY;\n', 'src/use.ts': "import { STRIPE_KEY } from './keys';\nconsole.log(STRIPE_KEY);\n" },
        { 'src/keys.ts': lines(`export const STRIPE_KEY = "${stripe}";`, `export const GITHUB_TOKEN = "${gh}";`) },
      ),
    );
    expect(api.publicApi.find((p) => p.symbol === 'STRIPE_KEY')?.signature).toEqual({ before: 'export const STRIPE_KEY = process.env.STRIPE_KEY', after: 'export const STRIPE_KEY = "sk_l****"' });
    expect(api.publicApi.find((p) => p.symbol === 'GITHUB_TOKEN')?.signature?.after).toBe('export const GITHUB_TOKEN = "ghp_****"');
    expect(api.findings.find((f) => f.id === 'api.signature:src/keys.ts')?.detail).toContain('sk_l****');
    expect(JSON.stringify(api)).not.toContain(stripe);
    expect(JSON.stringify(api)).not.toContain(gh);
  });

  it('trie contrats et endpoints par unités de code, indépendamment de la locale', async () => {
    const api = await analyzeApi(
      makeContext(
        { 'schema/a.graphql': 'type Query { a: Int }\n', 'schema/B.graphql': 'type Query { b: Int }\n' },
        {
          'schema/a.graphql': 'type Query { a: Int, a2: Int }\n',
          'schema/B.graphql': 'type Query { b: Int, b2: Int }\n',
          'src/r.ts': "import express from 'express';\napp.get('/a', h);\napp.get('/B', h);\n",
        },
      ),
    );
    expect(api.specs.map((s) => s.file)).toEqual(['schema/B.graphql', 'schema/a.graphql']);
    expect(api.endpoints.map((e) => e.path)).toEqual(['/B', '/a']);
  });

  it('un endpoint déplacé d’un fichier à un autre n’est pas un retrait', async () => {
    const api = await analyzeApi(
      makeContext(
        { 'src/orders.ts': "import express from 'express';\nrouter.post('/orders', create);\nrouter.get('/orders/:id', show);\n" },
        {
          'src/orders.ts': "import express from 'express';\nrouter.post('/orders', create);\n",
          'src/order-detail.ts': "import express from 'express';\nimport { load } from './db';\n\nrouter.get('/orders/:orderId', async (req, res) => res.json(await load(req.params.orderId)));\n",
        },
      ),
    );
    expect(api.endpoints).toMatchObject([{ method: 'GET', path: '/orders/{orderId}', status: 'modified', file: 'src/order-detail.ts', movedFrom: 'src/orders.ts', line: 4 }]);
    expect(api.findings).toEqual([]);
  });

  it('est déterministe', async () => {
    const files = [{ 'src/a.ts': "import express from 'express';\napp.get('/a', h);\n" }, { 'src/a.ts': "import express from 'express';\napp.get('/b', h);\napp.get('/a', h);\n" }] as const;
    const a = await analyzeApi(makeContext(files[0], files[1]));
    const b = await analyzeApi(makeContext(files[0], files[1]));
    expect(a).toEqual(b);
    expect(a.endpoints.map((e) => `${e.path} ${e.status}`)).toEqual(['/b added']);
  });
});

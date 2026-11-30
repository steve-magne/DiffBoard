import { afterAll, describe, expect, it } from 'vitest';
import { analyzeTests, disabledKind, extractTestCases, testStem } from '../src/analyzers/tests.js';
import { cleanup, makeContext } from './helpers.js';

afterAll(cleanup);

const lines = (...l: string[]) => l.join('\n') + '\n';
const ids = (r: Awaited<ReturnType<typeof analyzeTests>>) => r.findings.map((f) => `${f.severity} ${f.id}`).sort();

describe('extractTestCases', () => {
  it('JS / TS : it, test, variantes et commentaires ignorés', () => {
    const src = lines(
      "describe('panier', () => {",
      "  it('ajoute un article', () => {});",
      '  test("vide le panier", () => {});',
      '  it.skip(`ignore ${x}`, () => {});',
      "  test.only('focalisé', () => {});",
      "  xit('désactivé', () => {});",
      "  // it('commenté', () => {});",
      "  test.describe('bloc', () => {});",
      "  expect(/a/.test('a')).toBe(true);",
      '});',
    );
    expect(extractTestCases('cart.test.ts', src)).toEqual(['ajoute un article', 'vide le panier', 'ignore ${x}', 'focalisé', 'désactivé']);
  });

  it('Python, Go, Ruby, PHP', () => {
    expect(extractTestCases('test_cart.py', lines('def test_total():', '    pass', 'class T:', '    async def test_async(self):', '        pass', 'def helper():', '    pass'))).toEqual(['test_total', 'test_async']);
    expect(extractTestCases('cart_test.go', lines('func TestMain(m *testing.M) {}', 'func TestTotal(t *testing.T) {}', 'func BenchmarkTotal(b *testing.B) {}', 'func helper() {}'))).toEqual(['TestTotal', 'BenchmarkTotal']);
    expect(extractTestCases('cart_spec.rb', lines('describe Cart do', '  it "calcule le total" do', '  end', "  specify 'vide' do", '  end', 'end'))).toEqual(['calcule le total', 'vide']);
    expect(extractTestCases('CartTest.php', lines('public function testTotal(): void {}', 'private function helper() {}'))).toEqual(['testTotal']);
  });

  it('JVM / Rust / C# : annotation puis signature', () => {
    const java = lines('class CartTest {', '  @Test', '  @DisplayName("total")', '  void computesTotal() {}', '  void helper() {}', '  public void testLegacy() {}', '}');
    expect(extractTestCases('CartTest.java', java)).toEqual(['computesTotal', 'testLegacy']);
    expect(extractTestCases('CartTest.kt', lines('@Test', 'fun `calcule le total`() {}', '@Test fun vide() {}'))).toEqual(['calcule le total', 'vide']);
    expect(extractTestCases('lib.rs', lines('#[test]', 'fn adds() {}', '#[tokio::test]', 'async fn fetches() {}', 'fn helper() {}'))).toEqual(['adds', 'fetches']);
    expect(extractTestCases('CartTests.cs', lines('[Fact]', 'public void Total() {}', '[Theory]', '[InlineData(1)]', 'public async Task Many(int n) {}'))).toEqual(['Total', 'Many']);
  });
});

describe('testStem / disabledKind', () => {
  it.each([
    ['src/cart.test.ts', 'cart'],
    ['src/cart.spec.tsx', 'cart'],
    ['tests/test_cart.py', 'cart'],
    ['app/cart_test.py', 'cart'],
    ['internal/cart_test.go', 'cart'],
    ['src/test/java/CartTest.java', 'Cart'],
    ['src/test/kotlin/CartTests.kt', 'Cart'],
    ['spec/models/cart_spec.rb', 'cart'],
    ['test/helpers.ts', undefined],
  ])('%s → %s', (p, stem) => expect(testStem(p)).toBe(stem));

  it.each([
    ["  it.only('x', () => {})", 'typescript', 'only'],
    ["  test.describe.only('x', () => {})", 'typescript', 'only'],
    ["  fdescribe('x', () => {})", 'javascript', 'only'],
    ["  it.skip('x', () => {})", 'typescript', 'skip'],
    ["  xit('x', () => {})", 'javascript', 'skip'],
    ["  xdescribe('x', () => {})", 'javascript', 'skip'],
    ["  it.todo('x')", 'typescript', 'todo'],
    ['  @Disabled("flaky")', 'java', 'skip'],
    ['  @Ignore', 'kotlin', 'skip'],
    ['@pytest.mark.skip(reason="lent")', 'python', 'skip'],
    ['  t.Skip("pas en CI")', 'go', 'skip'],
    ['#[ignore]', 'rust', 'skip'],
    ["  skip 'plus tard'", 'ruby', 'skip'],
    ["  // it.only('x', () => {})", 'typescript', undefined],
    ['  const rows = query.skip(10);', 'typescript', undefined],
    ['  it.skipIf(isWindows)("x", () => {})', 'typescript', undefined],
    ['@pytest.mark.skipif(sys.platform == "win32")', 'python', undefined],
  ])('%s (%s) → %s', (line, lang, kind) => expect(disabledKind(line, lang)).toBe(kind));
});

describe('analyzeTests', () => {
  const MAP = lines(
    'version: 1',
    'modules:',
    '  - { id: core, name: Cœur, paths: ["src/**"] }',
    '  - { id: pay, name: Paiements, paths: ["src/payments.ts"], critical: true }',
  );
  const base = {
    '.diffboard/map.yml': MAP,
    'src/orders.ts': lines("import { charge } from './payments';", 'export const order = () => charge(1);'),
    'src/payments.ts': lines('export const charge = (n: number) => n;'),
    'src/discounts.ts': lines('export const discount = (n: number) => n;'),
    'src/format.ts': lines('export const fmt = (n: number) => String(n);'),
    'src/legacy.ts': lines('export const legacy = 1;'),
    'src/types.d.ts': lines('declare const x: number;'),
    'tests/orders.test.ts': lines(
      "import { it, expect, vi } from 'vitest';",
      "import { order } from '../src/orders';",
      "vi.mock('../src/payments');",
      "it('crée une commande', () => expect(order()).toBe(1));",
      "it('refuse un panier vide', () => {});",
    ),
    'src/format.test.ts': lines("import { it } from 'vitest';", "it('formate', () => {});"),
    'tests/legacy.test.ts': lines("import { legacy } from '../src/legacy';", "it('legacy', () => {});", "it('legacy 2', () => {});"),
    'tests/other.test.ts': lines("it('autre', () => {});"),
  };
  const head = {
    'src/orders.ts': lines("import { charge } from './payments';", "import { discount } from './discounts';", 'export const order = () => charge(discount(1));'),
    'src/payments.ts': lines('export const charge = (n: number) => n * 2;', 'export const refund = (n: number) => -n;'),
    'src/discounts.ts': lines('export const discount = (n: number) => n;', 'export const max = 30;'),
    'src/format.ts': lines('export const fmt = (n: number) => n.toFixed(2);'),
    'src/types.d.ts': lines('declare const x: number;', 'declare const y: number;'),
    'tests/orders.test.ts': lines(
      "import { it, expect, vi } from 'vitest';",
      "import { order } from '../src/orders';",
      "import { discount } from '../src/discounts';",
      "vi.mock('../src/payments');",
      "it.only('crée une commande', () => expect(order()).toBe(1));",
      "it('applique la remise', () => expect(discount(1)).toBe(1));",
      "it.todo('paiement en plusieurs fois');",
    ),
    'tests/legacy.test.ts': null,
    'tests/other.test.ts': lines("it.skip('autre', () => {});", "xit('encore', () => {});"),
    'src/__snapshots__/view.test.ts.snap': lines('exports[`vue 1`] = `<div/>`;'),
  };
  const ctx = makeContext(base, head);
  const result = analyzeTests(ctx);

  it('liste les tests modifiés, leurs cas et le code couvert (hors mocks)', async () => {
    const r = await result;
    const orders = r.changedTests.find((t) => t.file === 'tests/orders.test.ts')!;
    expect(orders.casesAdded).toEqual(['applique la remise', 'paiement en plusieurs fois']);
    expect(orders.casesRemoved).toEqual(['refuse un panier vide']);
    expect(orders.covers).toEqual(['src/discounts.ts', 'src/orders.ts']);
    expect(orders.mocked).toEqual(['src/payments.ts']);
    expect(orders.cases).toBe(3);
    const legacy = r.changedTests.find((t) => t.file === 'tests/legacy.test.ts')!;
    expect(legacy).toMatchObject({ status: 'deleted', casesRemoved: ['legacy', 'legacy 2'], covers: ['src/legacy.ts'] });
    expect(r.changedTests.map((t) => t.file)).toEqual(['tests/legacy.test.ts', 'tests/orders.test.ts', 'tests/other.test.ts']);
  });

  it('repère le code modifié sans test et le test existant à mettre à jour', async () => {
    const r = await result;
    expect(r.untested).toEqual([
      { file: 'src/payments.ts', additions: 2, critical: true },
      { file: 'src/format.ts', additions: 1, testFile: 'src/format.test.ts' },
    ]);
  });

  it('calcule le ratio sur les lignes non survolables', async () => {
    const r = await result;
    expect(r.sourceAdditions).toBe(6); // orders 2 + payments 2 + discounts 1 + format 1 (types.d.ts exclu)
    expect(r.testAdditions).toBe(6); // orders.test 4 + other.test 2
    expect(r.ratio).toBe(1);
  });

  it('relève les tests focalisés, désactivés et à écrire', async () => {
    const r = await result;
    expect(r.disabled.map((d) => `${d.file}:${d.line}:${d.kind}`)).toEqual([
      'tests/orders.test.ts:5:only',
      'tests/orders.test.ts:7:todo',
      'tests/other.test.ts:1:skip',
      'tests/other.test.ts:2:skip',
    ]);
    expect(r.snapshots).toEqual(['src/__snapshots__/view.test.ts.snap']);
    expect(ids(r)).toEqual([
      'critical tests.focused:tests/orders.test.ts',
      'info tests.snapshots',
      'info tests.todo:tests/orders.test.ts',
      'warning tests.critical-untested:src/payments.ts',
      'warning tests.disabled:tests/other.test.ts',
      'warning tests.test-deleted:tests/legacy.test.ts',
    ]);
    const crit = r.findings.find((f) => f.id === 'tests.critical-untested:src/payments.ts')!;
    expect(crit.detail).toContain('tests/orders.test.ts le remplace par un mock');
    expect(crit.detail).toContain('Ajouter un test qui exerce le vrai code.');
    const disabledFinding = r.findings.find((f) => f.id === 'tests.disabled:tests/other.test.ts')!;
    expect(disabledFinding.title).toBe('2 tests désactivés');
  });

  it('masque les secrets dans le texte des tests désactivés et les noms de cas', async () => {
    const token = ['sk', 'live', '51Hd8kQ2eZvKYlo2C0testKey9xYz'].join('_');
    const r = await analyzeTests(
      makeContext({ 'src/pay.test.ts': "it('paie', () => {});\n" }, { 'src/pay.test.ts': lines("it('paie', () => {});", `it.skip('paie avec ${token}', () => {});`, `it.only("rembourse", () => refund('${token}'));`) }),
    );
    expect(r.disabled.map((d) => d.text)).toEqual(["it.skip('paie avec sk_l****', () => {});", `it.only("rembourse", () => refund('sk_l****'));`]);
    expect(JSON.stringify(r)).not.toContain(token);
  });

  it('trie les fichiers par unités de code, indépendamment de la locale', async () => {
    const r = await analyzeTests(makeContext({ 'README.md': 'x\n' }, { 'test/a.test.ts': "it.skip('a', () => {});\n", 'test/B.test.ts': "it.skip('b', () => {});\n" }));
    expect(r.changedTests.map((t) => t.file)).toEqual(['test/B.test.ts', 'test/a.test.ts']);
    expect(r.disabled.map((d) => d.file)).toEqual(['test/B.test.ts', 'test/a.test.ts']);
  });

  it('signale les cas retirés sans remplacement, pas les renommages', async () => {
    const r = await analyzeTests(
      makeContext(
        { 'src/a.ts': 'export const a = 1;\n', 'src/a.test.ts': lines("it('un', () => {});", "it('deux', () => {});", "it('trois', () => {});") },
        { 'src/a.test.ts': lines("it('un (renommé)', () => {});") },
      ),
    );
    expect(r.changedTests[0]).toMatchObject({ casesAdded: ['un (renommé)'], casesRemoved: ['un', 'deux', 'trois'], covers: ['src/a.ts'] });
    const f = r.findings.find((x) => x.id === 'tests.cases-removed:src/a.test.ts')!;
    expect(f).toMatchObject({ severity: 'warning', title: '2 cas de test retirés' });

    const renamed = await analyzeTests(makeContext({ 'src/a.test.ts': lines("it('un', () => {});") }, { 'src/a.test.ts': lines("it('premier', () => {});") }));
    expect(renamed.findings).toEqual([]);
  });

  it('suppression de test cohérente avec la suppression du code : simple info', async () => {
    const r = await analyzeTests(
      makeContext({ 'app/cart.py': 'def total():\n    return 1\n', 'tests/test_cart.py': 'from app.cart import total\n\ndef test_total():\n    assert total() == 1\n' }, { 'app/cart.py': null, 'tests/test_cart.py': null }),
    );
    expect(r.changedTests[0]).toMatchObject({ status: 'deleted', covers: ['app/cart.py'], casesRemoved: ['test_total'] });
    expect(r.findings.map((f) => `${f.severity} ${f.id}`)).toEqual(['info tests.test-deleted:tests/test_cart.py']);
  });

  it('Go : convention foo_test.go ↔ foo.go dans le même paquet', async () => {
    const r = await analyzeTests(
      makeContext(
        { 'go.mod': 'module example.com/shop\n', 'cart/cart.go': 'package cart\n', 'cart/tax.go': 'package cart\n', 'cart/cart_test.go': 'package cart\n' },
        { 'cart/cart.go': 'package cart\n\nfunc Total() int { return 1 }\n', 'cart/tax.go': 'package cart\n\nfunc Tax() int { return 2 }\n', 'cart/cart_test.go': 'package cart\n\nfunc TestTotal(t *testing.T) {}\n' },
      ),
    );
    expect(r.changedTests[0]).toMatchObject({ file: 'cart/cart_test.go', casesAdded: ['TestTotal'], covers: ['cart/cart.go'] });
    expect(r.untested.map((u) => u.file)).toEqual(['cart/tax.go']);
  });

  it('PR sans test ni source : résultat vide, ratio nul', async () => {
    const r = await analyzeTests(makeContext({ 'README.md': 'a\n' }, { 'README.md': 'b\n' }));
    expect(r).toMatchObject({ changedTests: [], untested: [], disabled: [], findings: [], ratio: 0 });
  });
});

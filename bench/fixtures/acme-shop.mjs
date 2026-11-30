// PR de démonstration complète (Next.js, Prisma, Stripe, OpenAPI, Docker, GitHub Actions) : tous les spectres.
export { base, head } from '../../scripts/demo-fixture.mjs';

export const expected = {
  tags: { persona: ['tech-lead', 'security', 'dba', 'frontend', 'qa'], tech: ['nextjs', 'prisma', 'sql', 'openapi', 'docker', 'github-actions'] },
  must: [
    'critical:api.breaking:openapi.yaml',
    'critical:security.stripe-key:services/payments.ts',
    'database.drop-column:user.phone',
    'database.type-change:product.price',
    'architecture.rule:components->database',
    'api.endpoint-removed:app/api/orders/*/invoice/route.ts',
    'security.gha-pull-request-target:.github/workflows/ci.yml',
    'security.container-root:Dockerfile',
    'tests.critical-untested:services/payments.ts',
    'tests.disabled:tests/catalog.test.ts',
  ],
  mustNot: [],
  maxFindings: 25,
  level: 'critical',
};

# Default stack: TypeScript full-stack

Chosen to keep **one language, one runtime and a small dependency surface**. Deviations need an ADR.

| Concern | Default | Why |
|---|---|---|
| Runtime | Node.js current **LTS** | Predictable security patches, long support window |
| HTTP | `node:http` + **Hono** | Tiny, zero-dependency, Web-standard APIs |
| Validation | **zod** | One schema for the API boundary and the types |
| DB | **PostgreSQL** + `postgres` (porsager) driver, plain SQL migrations | No ORM upgrade treadmill |
| Frontend | Server-rendered HTML (Hono JSX) + progressive enhancement; add a SPA only via ADR | Far fewer client dependencies to patch |
| CSS | Plain CSS with custom properties | No build-tool churn |
| Tests | `node:test` (unit) + **Playwright** (acceptance/E2E) | Built-in runner; Playwright only as a dev dependency |
| Lint/format | **Biome** | One dev tool replaces eslint, prettier and their plugin sprawl |
| Container | Multi-stage build → `gcr.io/distroless/nodejs<LTS>-debian13:nonroot` | No shell, non-root |
| Updates | Renovate | Automated patch flow |

## Project skeleton
```
src/            app code (domain/, http/, db/)
tests/acceptance/   written by test-designer and LOCKED for the developer
tests/unit/     written by the developer
migrations/     numbered .sql files
Dockerfile  renovate.json  biome.json  tsconfig.json  RUNBOOK.md
.github/workflows/ci.yml
```
Copy from `templates/project/` when scaffolding.

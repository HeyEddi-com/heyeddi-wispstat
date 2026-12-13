# Engineering audit: 2026-12-13

Principles: **KISS**, **YAGNI**, **DRY**, **SOLID**, **Testable**.

**Findings:** 7

| Principle | Severity | File | Note |
|-----------|----------|------|------|
| KISS | warn | `src/api/queries.ts` | File has 405 lines (>400): consider splitting |
| KISS | warn | `src/api/routes.ts` | File has 668 lines (>400): consider splitting |
| KISS | warn | `src/cron/rollup.ts` | File has 403 lines (>400): consider splitting |
| CI | warn | `.github/workflows/ci.yml` | Action not pinned by commit SHA: actions/checkout@v4 |
| CI | warn | `.github/workflows/ci.yml` | Action not pinned by commit SHA: actions/setup-node@v4 |
| CI | warn | `.github/workflows/ci.yml` | No permissions block: the job token keeps its default scope |
| CI | warn | `.github/workflows/ci.yml` | Pipe without pipefail: a failure before the pipe is ignored |

## Next steps

1. Update `.heyeddi/docs/engineering/architecture.md` if modules changed
2. Add reuse entries before creating new wrappers
3. `append_decision.py` for non-obvious trade-offs

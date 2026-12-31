# Guidance for coding agents and contributors

HUGRPT is a local, single-user app that teaches research papers section by section: it imports a paper (arXiv or PDF), splits it into units, generates lessons and questions with Gemini, grades answers against the paper, and keeps progress in PostgreSQL (built in through PGlite, or a server when `DATABASE_URL` is set). A research workspace answers questions about arXiv papers with citations. Human contributors: see [CONTRIBUTING.md](CONTRIBUTING.md); everything below applies to you too.

## Commands

- `npm run check`: lint (zero warnings), strict typecheck, tests, production build. Run it before you finish.
- `npm test`: Node's test runner with an in-process PostgreSQL (PGlite); no network, database or key needed.
- `npm run setup`, `npm run doctor`, `npm run db -- migrate|status|reset --yes`, `npm run dev`.

## Rules

- **Scope.** Change only what the task needs. Don't refactor unrelated code or add features nobody asked for; mention follow-ups instead.
- **Dependencies.** Don't add frameworks, state libraries, agent frameworks, vector databases, queues or new API providers unless the task truly needs them. Explain any new package.
- **TypeScript.** Strict mode, explicit domain types, no `any`, no suppressed errors, minimal type assertions, one type per domain object.
- **AI.** Keep capabilities as separate focused functions (guides, questions, grading, research answers). Validate every model response with a Zod schema before use. Keep output grounded in the paper's text and keep section references; never substitute general model knowledge for paper evidence. The app, not the model, controls learning progression.
- **Database.** All SQL goes through `src/lib/db.ts` with parameters; never interpolate values. Wrap JSON values with `asJson()`. Every user-data query filters by `user_id`. Schema changes are new numbered files in `db/migrations/`; never edit a released migration. SQL must work on both drivers (PGlite and postgres.js).
- **Files.** Paper files go through `src/lib/file-store.ts` (keys are validated to stay inside `DATA_DIR`).
- **Security.** There is no sign-in. Keep the loopback-host and cross-site write checks in `src/proxy.ts`, keep secrets server-side (never in `NEXT_PUBLIC_` variables), and keep the server bound to `127.0.0.1`.
- **Verification.** Report what you ran and what you could not run. For user-facing changes, also check the behaviour in the running app, not only the build.

## Where things are

`src/app` (pages and API routes), `src/components`, `src/lib` (domain logic, `gemini.ts`, `db.ts`, `embedded-db.ts`, `migrations.ts`, `file-store.ts`, `ingestion/`, `retrieval/`, `research/`), `db/migrations`, `scripts` (`setup`, `doctor`, `db`, `eval`), `tests`. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how they fit together. See [CONTRIBUTING.md](CONTRIBUTING.md#updating-the-html-parser) for the npm workspace in `compat/domutils`.

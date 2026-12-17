# Contributing to HUGRPT

Thanks for helping. Bug reports, fixes and focused improvements are all welcome.

## Getting set up

Follow the [README quickstart](README.md#quickstart): Node 24, Docker (or your own PostgreSQL with pgvector), `npm ci`, `npm run setup`, add a Gemini key, `npm run dev`. `npm run doctor` tells you what's missing.

## Before you open a pull request

Run the full check, the same one CI runs:

```bash
npm run check
```

It runs ESLint (any warning fails), strict TypeScript, the unit tests and a production build, stopping at the first failure. `npm test` needs no database, network or API key: database tests run on an in-process PostgreSQL (PGlite), and every external call is stubbed. To also run the test that talks to a real PostgreSQL server through the production driver:

```bash
TEST_DATABASE_URL=postgres://hugrpt:hugrpt@127.0.0.1:54329/hugrpt npm test
```

CI runs that one against a pgvector service container.

## What a good change looks like

- **Small and focused.** One fix or feature per pull request. Explain what changes for someone using the app and how you checked it (for UI changes, a screenshot helps).
- **Tests.** Add or update tests for behaviour you change. Store and SQL changes get a PGlite test (`tests/test-db.mts` has helpers).
- **Strict TypeScript.** No `any`, no `@ts-ignore`, as few type assertions as possible. Validate data from the AI, the network and the database with Zod before using it.
- **Database changes.** Add a new file in `db/migrations/` with the next number (`0002_short_name.sql`); never edit a migration that has been released, because `npm run db -- migrate` refuses changed files. Keep every query parameterized, and filter user data by `user_id`.
- **AI features.** Keep each AI capability a focused function with a schema for its output, and ground questions, lessons and grades in the paper's own text.
- **Dependencies.** Prefer what is already installed and the platform. Explain any new package in the pull request.
- **Security.** The app has no sign-in, so the host and cross-site checks in `src/proxy.ts` matter. See [SECURITY.md](SECURITY.md).

## Reporting bugs

Open an issue with what you did, what you expected and what happened. Include the output of `npm run doctor` and any error from the terminal running the app. Remove your API key and any private paper text first.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).

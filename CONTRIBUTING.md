# Contributing to HUGRPT

Thanks for helping. Bug reports, fixes and focused improvements are all welcome.

## Getting set up

For local checks, use Node 24 or 26 (`nvm use` reads `.nvmrc`) and run `npm ci`. The tests need no database server, network or Gemini key. You can run a single file. For example, to check the setup diagnostics, run

```bash
node --import ./tests/support/register.mts --test tests/doctor-checks.test.mts
```

To use the app, follow the [README quick start](README.md#quick-start). Run `npm run doctor` after setup and resolve any failures. A missing Gemini key is expected until you add yours.

## Before you open a pull request

Run the full check, the same one CI runs:

```bash
npm run check
```

It runs ESLint (any warning fails), strict TypeScript, the unit tests and a production build, stopping at the first failure. `npm test` needs no database, network or API key: database tests run on an in-process PostgreSQL (PGlite), and every external call is stubbed. To also run the test that talks to a real PostgreSQL server through the production driver:

```bash
TEST_DATABASE_URL=postgres://hugrpt:hugrpt@127.0.0.1:54329/hugrpt npm test
```

That address is the Docker database from `docker-compose.yml`. CI uses a fresh pgvector service container, runs migrations twice, checks that the second run has nothing to apply, and verifies that only the missing Gemini key fails diagnostics.

## What a good change looks like

### Updating the HTML parser

Cheerio 1.2 uses older parser dependencies. The root manifest pins patched versions of `parse5` and `css-what`. The private workspace in `compat/domutils` forwards calls to upstream `domutils` 4.1.2 and restores the `isTag` export that Cheerio's selector engine expects. Install from the repository root so npm links the workspace. When updating Cheerio, check whether the overrides and adapter can be removed together.

Run `npm ls domutils domutils-patched css-what parse5` and `npm audit`, then check metadata, section extraction, tables, captions and figures with the focused suite.

```sh
node --import ./tests/support/register.mts --test tests/arxiv*.test.mts tests/document-html-layer.test.mts tests/lesson-figure*.test.mts
```

### Pull request checklist

- **Small and focused.** One fix or feature per pull request. Explain what changes for someone using the app and how you checked it (for UI changes, a screenshot helps).
- **Tests.** Add or update tests for behaviour you change. Store and SQL changes get a PGlite test (`tests/test-db.mts` has helpers).
- **Strict TypeScript.** No `any`, no `@ts-ignore`, as few type assertions as possible. Validate data from the AI, the network and the database with Zod before using it.
- **Database changes.** Add a new file in `db/migrations/` with the next number (`0002_short_name.sql`); never edit a migration that has been released, because `npm run db -- migrate` refuses changed files. Keep every query parameterized, and filter user data by `user_id`.
- **AI features.** Keep each AI capability a focused function with a schema for its output, and ground questions, lessons and grades in the paper's own text.
- **Dependencies.** Prefer what is already installed and the platform. Explain any new package in the pull request.
- **Security.** The app has no sign-in, so the host and cross-site checks in `src/proxy.ts` matter. See [SECURITY.md](SECURITY.md).

## Reporting bugs

Open an issue with what you did, what you expected and what happened. Include the output of `npm run doctor` and any error from the terminal running the app. Review both logs first. Remove API keys, connection strings, private paper text, and identifying details such as your home folder and database host.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).

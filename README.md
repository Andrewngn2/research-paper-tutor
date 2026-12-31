# HUGRPT

[![CI](https://github.com/Andrewngn2/research-paper-tutor/actions/workflows/ci.yml/badge.svg)](https://github.com/Andrewngn2/research-paper-tutor/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**A tutor for research papers that runs on your own computer.** Paste an arXiv link. HUGRPT teaches the paper one section at a time, asks you to explain it in your own words, and grades your answer against what the paper says. Ask it anything else and it answers with quotes it has checked against the PDF.

![Importing a paper, taking a lesson, getting an answer graded, then asking a question and opening the cited passage in the PDF](docs/images/demo.gif)

## Quick start

**1.** Install [Node.js](https://nodejs.org) (the LTS version) and [Git](https://git-scm.com/downloads), and get a free [Gemini API key](https://aistudio.google.com/apikey).

**2.** Paste this into a terminal (on Windows, use Command Prompt):

```bash
git clone https://github.com/Andrewngn2/research-paper-tutor.git && cd research-paper-tutor && npm ci && npm run setup && npm run dev
```

**3.** Paste your key when it asks, then open **[localhost:3000](http://localhost:3000)** and click a starter paper, such as **Attention Is All You Need**.

That's it: no Docker, no database to install, no account. Next time, run `npm run dev` in the `research-paper-tutor` folder.

Something not working? `npm run doctor` checks your install and says how to fix it.

## What it does

**Teaches a paper section by section.** Each unit covers the background you need, the vocabulary, the passage itself, and then questions you answer in your own words. Every grade shows its rubric and the paper text behind it, and you can challenge a grade you disagree with.

![A graded answer with feedback](docs/images/learn.webp)

**Answers questions with evidence you can check.** In the research workspace, each claim links to a quote. Click it and the PDF opens at that passage, highlighted. A quote that isn't in the paper is never shown as a citation, and the answer says so when the paper doesn't cover something.

![A research answer beside the PDF, with the cited sentence highlighted](docs/images/research.webp)

**Keeps your work on your machine.** Papers, lessons, answers and progress are stored in the project folder. Only paper text, your questions and your answers go to Google Gemini, using your own key.

## How it works

```mermaid
flowchart LR
  A[arXiv or PDF] --> B[Layout-aware<br/>parser]
  B --> C[Structure-aware<br/>chunks]
  C --> D[(PostgreSQL<br/>pgvector + full text)]
  Q[Question] --> R[Hybrid search<br/>rank fusion]
  D --> R
  R --> E[Evidence pack] --> G[Gemini]
  G --> V{Is each quote<br/>in the source?}
  V -- yes --> P[Citation with<br/>PDF coordinates]
  V -- no --> X[Rejected]
```

The model proposes and the code checks. Every model response must pass a schema, and every quoted passage is matched against the stored paper text before you see it. A claim whose quotes all fail is relabelled as interpretation.

- **Real PostgreSQL, nothing to install.** By default the database is [PGlite](https://pglite.dev) running inside the app. Set `DATABASE_URL` to use a PostgreSQL server; the same SQL runs on both.
- **Resumable ingestion.** Parsing and indexing run as database-leased jobs with fencing tokens. Stop the app halfway and the job picks up where it left off.
- **Safe without a login.** The server listens on loopback only, checks the `Host` header against DNS rebinding, and refuses writes from other websites.

[Architecture](docs/ARCHITECTURE.md) explains the design and its trade-offs.

### Measured results

The repository includes a retrieval benchmark: questions with exact gold passages from six openly licensed papers, split by paper. On the two held-out test papers:

| Measure | Result |
| --- | --- |
| Gold passage reached the model (62 answerable questions) | **88.7%** |
| Shown citations that support their claim (39 citations, 20 answers) | **94.9%** |
| Answer correctness, 0 to 2 | **1.85** |

This is a small benchmark. An AI model drafted the questions and audited the answers, with no independent human review, so read the numbers as a regression check and not a leaderboard score. One result went against the design: on these papers, vector search alone did as well as or better than the hybrid. [The full report](docs/evaluation/T0054-baseline.md) has every table, the failures and the method.

## AI usage limits

AI calls are capped by default to suit Gemini's free tier: 5 per minute and 60 per day for you, 10 per minute and 450 per day in total. Learning one section uses about 6 to 9 calls. With a paid key, raise the limits in `.env.local` (`AI_ACCOUNT_MINUTE_LIMIT`, `AI_ACCOUNT_DAY_LIMIT`, `AI_PROJECT_MINUTE_LIMIT`, `AI_PROJECT_DAY_LIMIT`) and restart the app.

## Configuration

All settings live in `.env.local`, which Git ignores. [`.env.example`](.env.example) explains each one.

| Setting | Default | What it does |
| --- | --- | --- |
| `GEMINI_API_KEY` | none (required) | Your Gemini API key |
| `GEMINI_MODEL` | `gemini-3.1-flash-lite` | The Gemini model for lessons, questions and grading |
| `DATABASE_URL` | empty | A PostgreSQL server to use in place of the built-in database |
| `DATA_DIR` | `./data` | Where the built-in database, saved PDFs and downloaded paper sources are kept |
| `AI_*_LIMIT` | see above | AI call limits |
| `RESEARCH_WORKSPACE_ENABLED` | on | Set to `false` to hide the research workspace |

## Using a PostgreSQL server

You don't need one, but any PostgreSQL 16 or newer with the [pgvector](https://github.com/pgvector/pgvector) extension works. Put its address in `.env.local` as `DATABASE_URL=postgres://user:password@host:5432/dbname` and run `npm run setup`. The user needs permission to create extensions the first time.

To run one in Docker, use the address below. `npm run setup` then starts the container in [`docker-compose.yml`](docker-compose.yml) for you.

```
DATABASE_URL=postgres://hugrpt:hugrpt@127.0.0.1:54329/hugrpt
```

Switching databases doesn't move your data: each one keeps its own papers and progress.

## Commands

| Command | What it does |
| --- | --- |
| `npm run setup` | Prepare or repair a local install (settings, database, key, checks) |
| `npm run dev` | Start the app at http://localhost:3000 |
| `npm run doctor` | Check Node, settings, the database, migrations and the data folder; add `-- --ai` to also test the Gemini key with one tiny request |
| `npm run db -- migrate` | Apply new database migrations (after pulling updates) |
| `npm run db -- status` | List applied and pending migrations |
| `npm run db -- reset --yes` | **Delete all data** and recreate the tables |
| `npm run build` then `npm start` | A production build, served at http://localhost:3000 (faster than dev) |
| `npm run check` | Lint, type check, tests and a production build (what CI runs) |

**After pulling updates:** stop the app, run `npm ci` and `npm run setup`, then start it again. With the built-in database, stop the app before any `npm run db` command.

## Your data

- Everything is in the data folder (`DATA_DIR`, default `data/`): the database, saved PDFs and downloaded arXiv files. To back it up, stop the app and copy the folder. If you set `DATABASE_URL`, the database is on that server instead.
- Paper text, your answers and research questions are sent to Google Gemini with your key. On the free tier, Google's [Gemini API terms](https://ai.google.dev/gemini-api/terms) allow it to use that data to improve its products. Don't send anything you wouldn't want Google to see.
- To delete everything, stop the app and delete the `data/` folder. With `DATABASE_URL` set, run `npm run db -- reset --yes` too.

The in-app page *Settings → Data and privacy* says the same.

## Security

HUGRPT has **no sign-in**: whoever can reach the server can see and change everything. It listens on `127.0.0.1` only, refuses requests addressed to any other host name, and rejects writes coming from other websites. Don't expose it to a network or the internet (no port forwarding, no `-H 0.0.0.0`). See [SECURITY.md](SECURITY.md).

## Troubleshooting

- **Something's wrong and you're not sure what:** run `npm run doctor`. Each failed check says how to fix it.
- **"The built-in database is in use by another process":** the app is already running in another terminal. Stop it there first.
- **Docker errors during setup:** these only appear when `DATABASE_URL` is the Docker address. Start Docker Desktop and run setup again, or empty `DATABASE_URL` to use the built-in database.
- **The home page says "Add a Gemini API key":** paste the key into `.env.local`, then stop the app (Ctrl+C) and run `npm run dev` again. Settings are read when the app starts.
- **AI requests fail right after adding a key:** run `npm run doctor -- --ai`. HTTP 400 or 403 means the key is wrong or not enabled for the Gemini API; HTTP 429 means its quota is used up for now.
- **"Usage limit reached":** you hit the per-minute or daily AI limit. Wait, or raise the limits (see [AI usage limits](#ai-usage-limits)).
- **A research paper stays at "processing" after you restarted the app:** a job interrupted by a restart resumes on its own within about 6 minutes.
- **Wrong Node version:** the app is tested on Node 24 and 26, and `npm run doctor` fails its Node check on any other. Install the LTS version from [nodejs.org](https://nodejs.org), or run `nvm install && nvm use`.
- **`Migrations: 1 pending` or similar:** run `npm run db -- migrate`.

### Windows

Use Command Prompt. Windows PowerShell can refuse to run `npm` and doesn't accept `&&`. HUGRPT also runs in [WSL 2](https://learn.microsoft.com/windows/wsl/install). In WSL, clone into the Linux file system (for example `~/research-paper-tutor`, not `/mnt/c/...`), which is much faster.

## Contributing

Bug reports and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). In short, run `npm run check` before opening a pull request.

**Stack:** Next.js 16, React 19, strict TypeScript, Zod, PostgreSQL with pgvector ([PGlite](https://pglite.dev) or [postgres.js](https://github.com/porsager/postgres)), PDF.js and the Gemini API. The tests run real SQL and need no database server, network or key.

| Path | Contents |
| --- | --- |
| `src/app` | Pages, layouts and API routes (`src/app/api`) |
| `src/components` | React components and their CSS modules |
| `src/lib` | Domain logic, AI calls (`gemini.ts`), the database (`db.ts`, `embedded-db.ts`), file storage (`file-store.ts`), research ingestion and retrieval |
| `src/proxy.ts` | Host and cross-site request checks |
| `db/migrations` | Database schema, applied in order by `npm run db -- migrate` |
| `scripts` | `setup`, `doctor`, `db`, and the retrieval evaluation harness (`scripts/eval`) |
| `tests` | Unit and database tests (`*.test.mts`) |
| `docs` | [Architecture](docs/ARCHITECTURE.md) and the [retrieval evaluation](docs/evaluation/T0054-baseline.md) |

## License

The project code uses the [MIT License](LICENSE). The bundled [Geist font](public/fonts/Geist-OFL.txt) and paper fixtures have separate terms. See the attribution and source records for the [sample PDF](fixtures/papers/README.md), [benchmark papers and derived document fixtures](fixtures/research/benchmark/README.md), and [HTML excerpts](fixtures/research/html/README.md).

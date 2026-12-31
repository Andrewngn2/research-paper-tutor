# HUGRPT: Research Paper Tutor

HUGRPT helps you learn from research papers one section at a time, on your own computer. Paste an arXiv link or upload a PDF. The app splits the paper into units, gives you a short lesson for each one, asks you to explain the ideas in your own words, and grades your answers against what the paper actually says. A research workspace lets you ask questions about arXiv papers and get answers that cite the exact passages.

Everything you save stays in a database and a folder on your machine. The only things sent over the internet are paper text and your answers to Google Gemini (using your own API key) and paper downloads from arXiv.

![The HUGRPT workspace](docs/images/workspace.jpg)

## What you need

- **Node.js 24.** The exact version is in [`.nvmrc`](.nvmrc); with [nvm](https://github.com/nvm-sh/nvm), run `nvm install && nvm use`.
- **Docker Desktop** (or Docker Engine with Compose), to run the bundled PostgreSQL database. Already have PostgreSQL 16+ with the [pgvector](https://github.com/pgvector/pgvector) extension? Then you don't need Docker; see [Using your own PostgreSQL](#using-your-own-postgresql).
- **A Gemini API key for AI features.** Get one in [Google AI Studio](https://aistudio.google.com/apikey). You can finish local setup and run the tests before adding a key.

## Quickstart

```bash
git clone https://github.com/Andrewngn2/research-paper-tutor.git
cd research-paper-tutor
npm ci
npm run setup
```

`npm run setup` creates `.env.local`, starts the database container, creates the tables and checks your local installation. If a check fails, follow its suggested fix and rerun setup. Once setup succeeds, follow these steps.

1. Open `.env.local` and paste your key after `GEMINI_API_KEY=`.
2. Run `npm run doctor` to check your settings, then start the app with `npm run dev`.
3. Open [http://localhost:3000](http://localhost:3000).

The first `npm run setup` downloads the database image (a few hundred MB), so give it a few minutes. Running it again is always safe.

To stop: press Ctrl+C in the terminal running the app. The database container keeps running in the background (it uses very little); stop it with `docker compose stop`, and the next `npm run setup` or `docker compose start` brings it back with your data.

## Using it

- **Learn a paper:** on the home page, paste an arXiv link or ID (or choose *Upload a PDF instead*). Each unit starts with a short lesson, then questions; answers are graded with feedback, and your progress is saved as you go.
- **Research workspace:** *Research* in the sidebar. Add an arXiv paper, wait while it is processed (a minute or two), then ask questions; answers cite passages you can open in the PDF.
- **Results and library:** past answers, grades and every saved paper are in the sidebar.

### AI usage limits

AI calls are capped by default to suit Gemini's free tier: 5 per minute and 60 per day for you, 10 per minute and 450 per day in total. Learning one section uses about 6 to 9 calls. With a paid key, raise the limits in `.env.local` (`AI_ACCOUNT_MINUTE_LIMIT`, `AI_ACCOUNT_DAY_LIMIT`, `AI_PROJECT_MINUTE_LIMIT`, `AI_PROJECT_DAY_LIMIT`) and restart the app.

## Configuration

All settings live in `.env.local`, which Git ignores. [`.env.example`](.env.example) explains each one.

| Setting | Default | What it does |
| --- | --- | --- |
| `GEMINI_API_KEY` | none (required) | Your Gemini API key |
| `GEMINI_MODEL` | `gemini-3.1-flash-lite` | The Gemini model for lessons, questions and grading |
| `DATABASE_URL` | the bundled container | PostgreSQL connection string |
| `DATA_DIR` | `./data` | Where saved PDFs and downloaded paper sources are kept |
| `AI_*_LIMIT` | see above | AI call limits |
| `RESEARCH_WORKSPACE_ENABLED` | on | Set to `false` to hide the research workspace |

## Using your own PostgreSQL

Any PostgreSQL 16 or newer works if the `vector` extension (pgvector) is installed on the server. Create a database, put its connection string in `.env.local` as `DATABASE_URL=postgres://user:password@host:5432/dbname`, then run `npm run setup`. It sees that `DATABASE_URL` isn't the bundled database, skips Docker, and creates the tables there. The user needs permission to create extensions the first time (or create the extension yourself with `create extension vector;`).

## Commands

| Command | What it does |
| --- | --- |
| `npm run setup` | Prepare or repair a local install (settings file, database, migrations, checks) |
| `npm run dev` | Start the app at http://localhost:3000 |
| `npm run doctor` | Check Node, settings, the database, pgvector, migrations and the data folder; add `-- --ai` to also test the Gemini key with one tiny request |
| `npm run db -- migrate` | Apply new database migrations (after pulling updates) |
| `npm run db -- status` | List applied and pending migrations |
| `npm run db -- reset --yes` | **Delete all data** and recreate the tables |
| `npm run build` then `npm start` | A production build, served at http://localhost:3000 (faster than dev) |
| `npm run check` | Lint, type check, tests and a production build (what CI runs) |

**After pulling updates:** run `npm ci` and `npm run db -- migrate`, then restart the app.

## Your data

- Papers, lessons, progress, answers and grades are in the PostgreSQL database (`DATABASE_URL`).
- Saved original PDFs and the arXiv files the research workspace downloads are in the data folder (`DATA_DIR`, default `data/`).
- Paper text, your answers and research questions are sent to Google Gemini with your key. On the free tier, Google's [Gemini API terms](https://ai.google.dev/gemini-api/terms) allow it to use that data to improve its products. Don't send anything you wouldn't want Google to see.
- To delete everything: stop the app, run `npm run db -- reset --yes`, and delete the `data/` folder. To remove the database container and its volume too, run `docker compose down -v`.

The in-app page *Settings → Data and privacy* says the same.

## Security

HUGRPT has **no sign-in**: whoever can reach the server can see and change everything. It listens on `127.0.0.1` only, refuses requests addressed to any other host name, and rejects writes coming from other websites. Don't expose it to a network or the internet (no port forwarding, no `-H 0.0.0.0`). See [SECURITY.md](SECURITY.md).

## Troubleshooting

- **Something's wrong and you're not sure what:** run `npm run doctor`. Each failed check says how to fix it.
- **`npm run setup` says Docker was not found, or the container won't start:** start Docker Desktop and run it again. If the error says port 54329 is already allocated, another program uses that port: stop it, or change the port in `docker-compose.yml` and `DATABASE_URL` to match.
- **The home page says "Add a Gemini API key":** paste the key into `.env.local`, then stop the app (Ctrl+C) and run `npm run dev` again. Settings are read when the app starts.
- **AI requests fail right after adding a key:** run `npm run doctor -- --ai`. HTTP 400 or 403 means the key is wrong or not enabled for the Gemini API; HTTP 429 means its quota is used up for now.
- **"Usage limit reached":** you hit the per-minute or daily AI limit. Wait, or raise the limits (see [AI usage limits](#ai-usage-limits)).
- **A research paper stays at "processing" after you restarted the app:** a job interrupted by a restart resumes on its own within about 6 minutes.
- **Wrong Node version:** `npm ci` warns about the engine and `npm run doctor` fails its Node check; the app is built and tested on Node 24 only. Run `nvm install && nvm use` (or install Node 24 from [nodejs.org](https://nodejs.org)).
- **`Migrations: 1 pending` or similar:** run `npm run db -- migrate`.

### Windows

Use [WSL 2](https://learn.microsoft.com/windows/wsl/install) with Docker Desktop's WSL integration turned on, and clone the repository inside the WSL file system (for example `~/research-paper-tutor`, not `/mnt/c/...`), which is much faster. Install Node 24 inside WSL with nvm, then follow the quickstart in the WSL terminal. Open http://localhost:3000 in your Windows browser as usual.

Running directly on Windows (PowerShell, no WSL) should also work with Docker Desktop and Node 24, but it is less tested.

## Contributing

Bug reports and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). In short, run `npm run check` before opening a pull request.

**Stack:** Next.js 16 (App Router), React 19, strict TypeScript, Zod, PostgreSQL with pgvector ([postgres.js](https://github.com/porsager/postgres)), the Gemini API. Tests run on Node's built-in runner against an in-process PostgreSQL ([PGlite](https://pglite.dev)), so `npm test` needs no database or network.

| Path | Contents |
| --- | --- |
| `src/app` | Pages, layouts and API routes (`src/app/api`) |
| `src/components` | React components and their CSS modules |
| `src/lib` | Domain logic, AI calls (`gemini.ts`), database stores (`db.ts`), file storage (`file-store.ts`), research ingestion and retrieval |
| `src/proxy.ts` | Host and cross-site request checks |
| `db/migrations` | Database schema, applied in order by `npm run db -- migrate` |
| `scripts` | `setup`, `doctor`, `db`, and the retrieval evaluation harness (`scripts/eval`) |
| `tests` | Unit and database tests (`*.test.mts`) |
| `docs/images` | Workspace screenshot |

## License

The project code uses the [MIT License](LICENSE). The bundled [Geist font](public/fonts/Geist-OFL.txt) and paper fixtures have separate terms. See the attribution and source records for the [sample PDF](fixtures/papers/README.md), [benchmark papers and derived document fixtures](fixtures/research/benchmark/README.md), and [HTML excerpts](fixtures/research/html/README.md).

# Architecture

HUGRPT is one Next.js process. It serves the pages and the API, runs background jobs, and by default hosts its own database. There is no queue, cache server or vector database to operate.

```mermaid
flowchart TB
  subgraph Browser
    UI[React workspace]
    PDF[PDF.js viewer]
  end
  subgraph Process[Node.js process on 127.0.0.1]
    Guard[proxy.ts<br/>host and origin checks]
    API[Route handlers]
    Jobs[Ingestion runner]
    DB[(PostgreSQL + pgvector<br/>PGlite in process)]
    Files[Data folder<br/>PDFs and sources]
  end
  UI --> Guard --> API
  PDF --> Guard
  API --> DB
  API --> Files
  Jobs --> DB
  Jobs --> Files
  Jobs --> arXiv[arXiv]
  API --> Gemini[Gemini API]
  Jobs --> Gemini
```

There are two halves that share the database and the model client:

- **The tutor** splits a paper into sections, then generates lessons and questions and grades answers.
- **The research workspace** indexes arXiv papers and answers questions with citations.

## The rule behind the design

**The model proposes; the code decides.** Model output is untrusted input. Each AI capability is its own function with its own prompt, and its response must pass a Zod schema before anything uses it. The model never chooses what the learner sees next, never writes to the database, and never has the last word on whether a citation is real.

## The database

All SQL goes through [`src/lib/db.ts`](../src/lib/db.ts), a small interface (`rows`, `execute`, `rpc`, `transaction`) over a driver. There are two drivers:

| Driver | When | Notes |
| --- | --- | --- |
| [PGlite](https://pglite.dev) | `DATABASE_URL` is empty (the default) | PostgreSQL compiled to WebAssembly, in process, with files in `data/db` |
| [postgres.js](https://github.com/porsager/postgres) | `DATABASE_URL` is set | Any PostgreSQL 16+ with pgvector |

Both run the same migrations and the same SQL functions, so there is one schema to maintain. The tests use the PGlite driver, which means they run real SQL; CI also runs the postgres.js driver against a server, because the two serialize JSON parameters differently.

[`embedded-db.ts`](../src/lib/embedded-db.ts) opens the built-in database on the first query and applies pending migrations. Two processes writing the same files would corrupt them, so a lock file records the owner's process ID. A lock left by a crash, or from before a reboot, doesn't count.

**Trade-off:** PGlite runs one statement at a time. That suits one person on one computer. Anything larger should set `DATABASE_URL`.

## Ingestion

Adding a research paper creates a job that moves through `resolve → download → store → build → chunk → embed → validate → publish`.

- **Jobs are leased.** A runner claims a step by taking a lease in the database and receives a fencing token. Work from a runner whose lease expired is refused, so a job can't be processed twice.
- **Steps are idempotent.** Each one looks for its own output first, which makes it safe to repeat after a crash.
- **Interrupted jobs resume.** The runner looks for due jobs when the server starts and every ten minutes after that.
- **Embedding is paced.** Batches wait for the per-minute budget, so a long paper fits Gemini's free tier.
- **Publishing is one switch.** A new index is built beside the old one, validated, and then made active in a single transaction.

**Parsing.** [`pdf-structure.ts`](../src/lib/document/pdf-structure.ts) turns PDF.js text into typed elements (headings, paragraphs, equations, captions, references) with their page coordinates. It is deterministic: the same PDF always produces the same elements and IDs.

**Chunking.** [`chunker.ts`](../src/lib/retrieval/chunker.ts) never crosses a section boundary and keeps an equation together with the sentence that introduces it. Every chunk records which characters of which element it came from. That exact provenance is what later lets a quote be drawn on the page.

## Answering a question

1. **Route.** Rules, not a model call, spot references such as "Table 2" or "Eq. 3" and classify the question.
2. **Search.** Vector similarity, English full text and exact-token full text run in PostgreSQL. Labelled elements named in the question are pinned.
3. **Fuse.** Reciprocal rank fusion merges the lists. Overlapping chunks are deduplicated.
4. **Pack.** The best evidence that fits the token budget is assembled, with neighbouring passages expanded to their parent section when that is cheaper.
5. **Generate.** Gemini answers in a fixed JSON shape. Paper text is passed as delimited data, so instructions inside a paper stay data.
6. **Verify.** [`citations.ts`](../src/lib/research/citations.ts) checks each quote: the evidence ID must exist, the paper must belong to this question, and the text must appear verbatim on whole-word boundaries. A quote that passes gets page coordinates. One that fails is dropped, and a claim left with no citation is relabelled as interpretation.
7. **Repair, once.** If more than half of the claims lost their citations, the model gets one more attempt.

Verification proves that a quote is in the paper. It doesn't prove that the quote supports the claim, which is why the evaluation measures that separately.

## Teaching and grading

Lessons and questions are cached by a hash of the section text, the model, and the prompt and schema versions. Reopening a lesson costs nothing, and changing a prompt can't silently reuse old output.

A grade is made from the question's rubric and the section's text, and both are shown with it. A learner can challenge a grade once. Progression through a section is ordinary application code.

## Security

There is no login, so the boundary is the machine itself.

- The server binds to `127.0.0.1`.
- [`proxy.ts`](../src/proxy.ts) refuses any `Host` that isn't a loopback name. This blocks DNS rebinding, where a website points its own domain at your computer.
- Writes from other sites are refused by `Sec-Fetch-Site` and `Origin`.
- File keys are checked so that none can leave the data folder. SQL values are always parameters.
- The API key stays on the server and is never sent to the browser.

## Evaluation

[`scripts/eval`](../scripts/eval) runs the shipped retrieval and answer code against [195 benchmark items](../fixtures/research/benchmark/README.md) with gold passages, on four development papers and two held-out test papers. Results from the test papers:

| Retrieval, 62 answerable questions | Vector only | Full text only | Hybrid (shipped) |
| --- | --- | --- | --- |
| Recall@5 | **0.835** | 0.632 | 0.769 |
| Recall@10 | **0.954** | 0.734 | 0.866 |
| nDCG@10 | **0.828** | 0.609 | 0.753 |
| Gold passage in the evidence pack | **0.935** | 0.742 | 0.887 |

Vector search alone won. The project's own rule for adopting hybrid search was not met, and hybrid was kept anyway as a judgement call: exact-token search is what finds a symbol or a table by name, and two papers are too few to settle it. Changing that default is a good first experiment for a contributor.

On 20 sampled test answers, 37 of 39 shown citations supported their claim. The questions were drafted, and the answers audited, by an AI model with no independent human check. [The report](evaluation/T0054-baseline.md) lists every failure.

## Known limits

- PDFs without a text layer (scans) are not supported. There is no OCR.
- Equations from PDFs are matched as glyphs, so a citation can miss when a formula is typeset unusually.
- Gemini is the only model provider.
- One user per install.

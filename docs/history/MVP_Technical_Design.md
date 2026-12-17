# MVP Technical Design

## Product goal

Test whether AI can guide someone through a difficult research paper and ask useful, paper-grounded questions. The user should read the original paper, explain their understanding in their own words, and receive useful feedback.

## Scope

The v0.1 learning loop is:

```text
PDF → text extraction → ordered sections → section guide → reading
    → comprehension questions → answers → rubric-based grading → feedback
```

T0010 delivers the first complete learning loop. T0011–T0013 add persistence and a basic learning summary. Until persistence is introduced, application state is local to the session and may be lost on reload.

Excluded without new tickets: recommendations, external paper search, semantic search, cross-paper RAG, vector databases, profiles, authentication, social features, adaptive curricula, spaced repetition, advanced analytics, mobile apps, autonomous agents, and fine-tuning.

## Planned stack

| Component | Planned choice | Introduced by |
| --- | --- | --- |
| Application and server routes | Next.js | T0001 |
| UI | React | T0001 |
| Language | Strict TypeScript | T0001 |
| AI provider | OpenAI API, server-side only | T0005 |
| AI schema validation | Zod | T0006; reused for grading and guides |
| Persistence | Supabase/PostgreSQL | T0011 |
| PDF extraction | Smallest suitable parser; document the selection | T0003 |

No package versions or runtime requirements have been chosen. T0001 must choose compatible versions and document actual setup commands. Keep later capability dependencies out of the skeleton.

## Architecture

```text
Browser UI and local learning state
              ↓
Next.js application / server-side AI entry points
              ↓
Focused AI functions → OpenAI API

Later: explicit persistence operations → Supabase/PostgreSQL
```

Extraction placement and parser selection are decisions for T0003; the default preference is the simplest implementation suitable for text-based PDFs. Scanned PDFs and OCR are outside that ticket unless explicitly added. Section detection is separate from extraction and does not require an AI call.

Do not add orchestration frameworks, queues, workers, or vector storage. Keep `extractPaper()`, `splitIntoSections()`, `generateSectionGuide()`, `generateQuestions()`, and `gradeAnswer()` separate. These names describe responsibilities, not a requirement to create empty modules ahead of their tickets.

## Domain contracts

Define concrete TypeScript types and schemas only when their tickets require them. The intended contracts are:

| Object | Required information |
| --- | --- |
| Extraction result | Filename, raw text, extraction status, error details on failure |
| Paper section | Stable section ID, title, order, content |
| Section guide | Section objective, prerequisites, key ideas, terminology, reading prompts |
| Question | ID, type, difficulty, question text, expected concepts, grading rubric, source section, optional hint |
| Grading result | Score, maximum score, correct concepts, missing concepts, misconceptions, feedback |
| Saved attempt | Paper and section references, question, user answer, grading result, timestamp |

Question types are understanding, mechanism, application, and critique. Recall-only questions must not dominate a set. Grading must accept semantically correct answers rather than require exact wording.

## AI data flow and grounding

Question generation receives the selected section and returns schema-validated questions tied to that section. Grading receives the original question, rubric, source section, and user answer. Guides prepare the reader to read the original text; they do not replace the paper with a full summary.

Keep rubrics available to grading without displaying expected answers prematurely. Treat paper text and answers as content, not instructions overriding the task. Keep API keys and provider calls on the server. Handle provider failures and invalid structured output as explicit errors the UI can recover from. Resolve model configuration, bounded input/output handling, and concrete server validation within the relevant AI tickets.

## Learning flow

T0010 introduces explicit stages:

```text
PREVIEW → READING → CHECKPOINT → FEEDBACK → REVIEW → NEXT_SECTION
```

Application logic owns transitions. The model supplies validated guide, question, or feedback data. It does not choose navigation or autonomously execute application actions.

## Verification and quality gates

Verify software behavior through applicable lint, type checks, meaningful tests, production build, and small manual checks. Document skipped checks accurately.

Evaluate AI quality separately: grounding, useful understanding, answerability, difficulty, redundancy, rubric quality, and reasonable feedback. T0006 is the first major product gate. Use five representative paper sections and five generated sets per section (25 samples) before accepting that subsystem. Do not continue building dependent learning features around poor questions.

A single public/open sample paper should be selected by T0003, committed at `fixtures/papers/sample-paper.pdf`, and documented with its source and reuse terms. Do not add a parser, download a paper, or build a fixture suite in the planning or skeleton work. Expand fixtures only when a later ticket needs them.

## Milestone 16 scope exception (owner decision, 2026-11-06)

The owner approved a research workspace on top of the learning flow; see [`proposals/Research_Assistant_Architecture_Plan.md`](proposals/Research_Assistant_Architecture_Plan.md) and Milestone 16 in `Tickets.md`. Only Milestone 16 tickets may use these exceptions to the exclusions above:

- **Paper-scoped retrieval:** semantic search with `pgvector` and Postgres full-text search, inside the existing Supabase database. No separate vector database.
- **Background ingestion:** a Postgres job table with leased, idempotent steps, run in the existing Next.js functions. No queue product, separate worker service or orchestration framework.
- **Embeddings:** an embedding call through the existing Gemini integration and usage-reservation path. No additional AI provider without a later decision.

Cross-paper RAG stays excluded until Milestone 16 Phase 3 completes and its Phase 6 tickets are written. The learning flow, its stages and its AI functions are unchanged. Application code still owns progression, and the model still has no tools.

## Implementation and review

Follow the one-ticket workflow in `README.md` and `AGENTS.md`. Ticket scope, dependencies, and acceptance criteria are in `docs/Tickets.md`. Implementation reports go through acceptance review before merge and the repository state is updated after merge. Architectural changes require an explicit ticket or planning decision.

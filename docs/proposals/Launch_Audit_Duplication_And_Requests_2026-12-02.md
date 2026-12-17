# Launch audit: duplication, sources of truth, and request efficiency

- Date: 2026-12-02
- Code audited: `main` at `cd73c5a` (the deployed code). The `codex/t0038-research-assistant-plan` checkout is 197 commits behind it.
- Live database checked: Supabase performance and security advisors, plus table statistics.
- Method: three read-only audits (server duplication, client duplication, request efficiency). Every High finding, and a sample of the others, was re-checked against the code by hand.
- Nothing was changed. Per `AGENTS.md`, each fix below needs its own ticket.

Line numbers refer to `main` at `cd73c5a`.

---

## P0: fix before advertising

These are bugs users will hit, or problems that get worse with every extra concurrent user.

| # | Problem | Where | What happens now | Fix |
|---|---|---|---|---|
| 1 | **Answers over 8,000 characters cannot be graded.** | Textarea `paper-upload.tsx:1359` and `WorkspaceAnswerSchema` `paper-workspaces.ts:20` allow 20,000 characters. `attempts.ts:11` also allows 20,000. `AnswerGradingRequestSchema` `grading.ts:14` allows only 8,000. | The answer is saved, but `/api/grade` returns "The answer or grading context is incomplete", so it can never be graded. | Export one `ANSWER_MAX` and use it in all four places. |
| 2 | **"Continue learning", the sidebar and profile counts are wrong for users with more than 20 papers.** | The server pages by `order("id").limit(21)` (`paper-workspaces-store.ts:62`). The client sorts the loaded page by `updatedAt` (`paper-library-sidebar.tsx:18`). Only Library and Results load more pages (`paper-upload.tsx:724`). "Papers saved" is `papers.length` (`paper-upload.tsx:1577`). Attempts are capped at 500 (`api/attempts/route.ts:23`). | Users see a random 20 papers sorted by recency, so the paper they used last can be missing. Streaks and counts stop at whatever has loaded. | Page by `(updated_at desc, id)` and add an index for it. Return total counts from the server. |
| 3 | **Two Supabase Auth round-trips on every API call.** | `proxy.ts:31` calls `getClaims()`, then `required-auth.ts:33` calls `getUser()`. The browser also calls `getUser` (`auth-nav.tsx:34`, `profile-panel.tsx:26`). | A cold dashboard load makes about 10 API calls, so 10–20 Auth round-trips. That adds latency to every Vercel function call, and Supabase Auth rate limits hit sooner under launch traffic. | Switch the project to asymmetric JWT signing keys, so `getClaims` verifies locally. Then have `requireApiUser` use claims, and keep `getUser` for destructive actions (delete account or data). |
| 4 | **Lesson figures are re-downloaded from arXiv through a *global* 3-second gate.** | `lesson-figure-fetch.ts:30-80`, `generation-cache-store.ts:75-78`. The in-memory `htmlCache` (`:15`) rarely survives a Workers isolate. | Every unit lesson re-fetches up to 10 MB of HTML plus every figure image, one request per 3 s across **all users**. With more users, everyone queues behind each other. This is the clearest scaling blocker. | Store each paper's figure list and images (Storage or a column) the first time they are fetched. Later lessons read from the stored copy. |
| 5 | **Each paper load reads the whole row, including the full text, twice over.** | `loadOwnedPaper` uses `WORKSPACE_COLUMNS` (`paper-workspaces-store.ts:23,74`): `extracted_text` (up to 1M characters) plus `sections`, which holds the same text again. | It runs on every autosave (650 ms debounce), every `/api/guides` and `/api/questions` GET, ask, orientation, synthesis, and the PDF routes, which only need `pdf_path`. Today's papers average about 43K characters (about 100 KB per call), and long papers cost much more. | Add narrow loaders, for example `id,revision,updated_at,pdf_path` and `sections,progress,paper_metadata,revision`. Keep `extracted_text` for `GET /api/papers/[id]` only. |
| 6 | **The course page sends one request per unit.** | `course-page.tsx:67-81` uses an unbounded `Promise.all`. `paper-summary.tsx:33-36` does the same with 4 at a time. | A 25-unit paper means about 25 `/api/guides` calls. Each costs an auth check (finding 3), a full paper read (finding 5) and full artifact content. | One batch endpoint (`?artifactIds=a,b,c`) that checks ownership once, runs `.in("id", ids)` and selects only the preview fields. |
| 7 | **Every graded answer re-downloads up to 500 attempts.** | `paper-upload.tsx:402` calls `refreshAttempts()` after `POST /api/attempts`. Attempt deletion (`:354`) and paper deletion (`:381`) also refetch everything after a local change. | Results get slower with every answer the user saves. | Add the row the POST already returns to local state. In GET, run the legacy count in parallel with the list query. |
| 8 | **One question generation can make up to 6 reserved Gemini calls.** | `gemini.ts:137-145,161-166` retries a 5xx 3 times, then the repair pass can retry 3 more. Each call takes up to 45 s, against `maxDuration` 180 (`api/questions/route.ts:5`). The comment in `generation-deadline.ts:6-14` still says three. | During a Gemini outage, a user can use up 6 of their daily allowance on a request that times out anyway. | Cap total attempts across the first try and the repair pass, make retries stop before the deadline, and derive the client timeout from the same constants. |
| 9 | **Ingestion polling never stops and writes to the database on every poll.** | `research-workspace.tsx:100-125` and `research-home.tsx:99` call `pollUntil` with no `limitMs`, and keep polling while the tab is hidden. Each poll then runs the `addLibraryItem` RPC plus 3 queries (`research/submission.ts:214-216`). | A stuck job left in an open tab keeps hitting the database every 5 s indefinitely. | Add the library item once, pause while the tab is hidden, and set a `limitMs`. |

**Live database settings** (from the Supabase advisors):
- **Leaked password protection is off.** Turn it on in Supabase → Authentication → Password security. This is a dashboard toggle, so you have to do it yourself.
- **18 foreign keys have no index.** That doesn't matter at today's table sizes (all under 250 rows). The ones on growth paths are worth adding:
  - `ingestion_jobs(paper_version_id)`, ideally partial `WHERE status IN ('queued','running')`
  - `messages(conversation fk)`
  - `library_items(paper_id)`
  - `message_citations(paper_version_id)`
- **"RLS enabled, no policy" (28 tables) is intentional.** All data access uses the service-role client, so this is a deny-all for anon and authenticated users. Leave it.

---

## P1: speed-ups from parallel calls

Each of these calls is independent of the others in its group. Every one was checked to confirm nothing it does needs an earlier call's result.

| Where | Now | Change |
|---|---|---|
| `research/ask.ts:384,387` | `findConversation` and then `findMessageByRequest`, one after the other | `Promise.all` |
| `research/ask.ts:397` and `retrieval/search.ts:324` | `resolveSearchScope` RPC runs **twice** per question | Pass the scope through instead |
| `retrieval/search.ts:335-348` | Full-text and label searches wait for the embedding reservation and the Gemini embed | Start the full-text and label searches first, then await the embedding alongside them (only the dense search needs the vector) |
| `research/submission.ts:140-149` (`getPaperVersionDetail`) | 4 levels of sequential queries | Run scope check, version and active job with `Promise.all`; return nothing until the scope check passes |
| `pdf-delivery.ts:87-99` | 5 sequential calls | Embed `papers(arxiv_id)` in the version query and run the source-file lookup in parallel |
| `grade-challenge-store.ts:81-85` plus `challenges/route.ts:442` | The paper is read 3 times, and up to 51 question sets with full content, to find one question | Load the paper once and look up by `questionSetId` |
| `paper-upload.tsx:688-692` | Missing artifacts fetched one at a time | `Promise.all` |
| `paper-upload.tsx:204,704` | History refetches after every generation, because `historyKey` includes the guide and question-set ids | Key the effect on paper and section only |
| `research-chat.tsx:297-303` | Conversation list, then the initial conversation | Fetch both in parallel when an initial id is given |
| `conversations-store.ts:287-289`, `paper-folders-store.ts:96-106`, `paper-threads-store.ts:24-31` | 2 sequential queries each | `Promise.all`, or one `!inner` join |
| `paper-workspaces-store.ts:199-201` | Downloads the whole PDF (up to 20 MB) to check 5 header bytes | Range request `bytes=0-4` |

---

## P1: competing sources of truth (can cause drift)

1. **The pipeline key hard-codes version strings that the pipeline steps own.**
   - Where: `ingestion/resolve.ts:30-33` re-declares `"doc-v1"`, `"chunk-v1"` and `"gemini-embedding-2@768"`. The steps use their own constants: `PDF_BUILDER_VERSION` (`document/pdf-structure.ts:44`), `CHUNKER_VERSION` (`retrieval/chunker.ts:50`) and `GEMINI_EMBEDDING_SPACE.id` (`retrieval/embeddings.ts:20`).
   - Risk: bumping a step's version without the key would reuse old jobs.
   - Fix: import the real constants in `resolve.ts`.
2. **The AI allowance is held in two client states.**
   - Where: `UsageMeter` (`usage-meter.tsx:17,54`) and `useAiAllowance` (`reader-questions.tsx:83-103`, mounted 3 times). Only the meter refreshes when the tab becomes visible again.
   - Risk: the composer can say "allowance used" while the meter shows requests left.
   - Fix: one shared store.
3. **The paper list goes stale after saves.**
   - Where: `flush` (`use-paper-workspace.ts:107-133`) doesn't update `papers`. Live overlays are applied unevenly (`paper-upload.tsx:182,192,194`).
   - Fix: derive one `liveLibrary` and pass it everywhere.
4. **A failed folder change can undo a change that succeeded.**
   - Where: `use-paper-folders.ts:52-61` restores a render-time snapshot.
   - Fix: re-`load()` from the server on failure.
5. **The Gemini output schema for grading is hand-written and drops every bound.**
   - Where: `grading.ts:30` (and the same for questions at `questions.ts:80`). Gemini can return output that Zod then rejects, which wastes a reserved call.
   - Fix: generate them with `z.toJSONSchema`, as the other seven already are.
6. **The Supabase URL comes from two env vars.**
   - Where: `NEXT_PUBLIC_SUPABASE_URL` (`supabase-auth.ts:3`) and `SUPABASE_URL` (`supabase-admin.ts:8`).
   - Risk: if they ever differ, users from one project get written into another database.
   - Fix: assert they are equal at startup.
7. **Two arXiv import pipelines with different limits.**
   - The old path, `/api/arxiv` (`arxiv-ingestion.ts`), allows 10 MiB HTML, 20 MiB PDF and 500 pages, with no per-account cap.
   - The research path (`ingestion/sources.ts:36-38`, `pdf-layer.ts:42`, `submission.ts:29`) allows 15/50 MiB and 300 pages, with 20 imports per day.
   - Only the research path hardens server-side pdf.js (`pdf-layer.ts:381-390` versus `pdf-extraction.ts:73`).
   - Fix: share the limits and the hardened pdf.js options.
8. **Two token secrets.**
   - Generation recovery signs with `SUPABASE_SECRET_KEY` (`generation-cache-store.ts:89,93`), so rotating that key silently invalidates recovery tokens.
   - Ingestion uses a dedicated `INGESTION_HMAC_SECRET` (`ingestion/jobs.ts:32`).
   - Fix: give recovery its own secret too.

---

## P2: duplicate code (maintenance, no current bug)

- **Client fetch helpers.**
  - `readApiResponse` (`use-paper-workspace.ts:24-31`) has a workspace-specific fallback message and throws on non-JSON bodies.
  - `body.error` extraction is hand-rolled in 4 components.
  - Signed-out detection matches the string "Log in" in 4 places.
  - `research-api.ts` is a separate wrapper with no 401 handling, and the 401 redirect drops the user's current page.
  - Fix: one `apiRequest()` that returns a typed error.
- **Guide-artifact fetch written 3 times** (`paper-summary.tsx:33`, `course-page.tsx:72`, `paper-upload.tsx:683`), with different 401 behaviour.
- **Grade request written twice** (`paper-upload.tsx:425`, `beginner-lesson.tsx:126`).
- **Server error-to-response mappers ×4:** `paper-workspaces-http.ts:47`, `paper-folders-store.ts:113`, `content-flags-store.ts:97`, `research/submission.ts:51`.
- **Cursor codecs ×2:** `papers-store.ts:93`, `conversations-store.ts:109`.
- **Gemini plumbing.**
  - `getGeneratedText` and `extractGeneratedText` are identical: `gemini.ts:485`, `research/answer.ts:173`.
  - `GEMINI_API_ROOT` is defined 3 times, and `GEMINI_API_KEY` is read 3 times.
- **Inlined regexes.**
  - The paper-id regex is inlined about 10 times instead of using `PaperIdSchema`.
  - The section-id bound is repeated about 10 times.
  - The arXiv-id regex appears 3 times.
- **Duplicated enums:**
  - `ArxivStage` / `ArxivProgressSchema`
  - `ChunkKindSchema` / `ChunkKind`
  - `GenerationKind` / `GenerationKindSchema`
- **Paper title worked out 3 ways.** Uploads keep ".pdf" in the browser tab title. Fix: one `paperTitle()`.
- **Library search vs sidebar search:** two matchers that give different results.
- **Hard-coded client limits** copy lib constants:
  - arXiv input 500
  - folder name 80
  - beginner answer 1200
- **`researchPaperHref` exists twice;** the reduced-motion check is re-implemented 4 times.
- **Dead code:** `guides.ts:34,54,64` (`GEMINI_GUIDE_OUTPUT_SCHEMA`, `normalizeEvidence`, `parseSectionGuide`).
- **Stale comment:** `ai-usage-policy.ts:48` says 10 papers per day; the code says 20.
- **Two LaTeX-repair strategies with different command lists:** `latex-escapes.ts`, `research/answer.ts:201`.
- **Two section-id slug builders** (`paper-sections.ts:42`, `research-paper.ts:33`). These are stored keys, so any merge must produce byte-identical output.
- **Two PDF viewers and two library and Q&A histories:**
  - The course reader and Research differ by design today.
  - Decide which flow owns arXiv import before a user ends up with the same paper twice.

---

## Checked and already sound

- **Paper and folder lists:** both use column-narrowed reads. The paper list uses keyset pagination; the folder library uses `Promise.all`.
- **Hybrid search:** its 4 searches run in parallel.
- **Embeddings:** batched 50 per call, with usage reserved first.
- **AI usage:** `reserveAiCall` always runs **before** the Gemini call.
- **Generation reuse:** guides, questions, orientation and the synthesis rubric reuse cached results.
- **Timeouts:** every Gemini and arXiv fetch has one.
- **Client state:**
  - The usage meter refreshes on events and does not poll.
  - The research fetches abort on unmount.
  - There is a single `PaperUpload` instance across dashboard routes.
- **One factory per Supabase client;** every non-internal route goes through `requireApiUser`.
- **SQL CHECK enums match the TypeScript enums.**
- **Core indexes are in place:**
  - `question_attempts(owner_user_id, created_at)`
  - `conversations(user_id, updated_at)`
  - `messages(conversation_id, ordinal)`
  - the `ai_usage_windows` primary key
- **Full-text search:** the `search_chunks_fts` `CASE` expression can't use the GIN index. Search is scoped to one paper's chunk set first, so this is fine at any realistic size.

## Suggested ticket grouping

1. **Grading-length fix** (P0 #1): small and user-facing. Do first.
2. **Auth round-trips** (P0 #3): a Supabase JWT signing-key switch plus `requireApiUser`.
3. **Narrow paper loaders, batch previews, local attempt append** (P0 #5–#7).
4. **Recency paging and server counts** (P0 #2).
5. **Stored lesson figures** (P0 #4).
6. **Gemini retry budget** (P0 #8) and **polling limits** (P0 #9).
7. **Research path parallelization** (the P1 table).
8. **Source-of-truth cleanups** (P1 list), then **P2 duplicate removal**.

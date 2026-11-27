# Sidebar Paper Threads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each paper in the sidebar's Papers tree opens a dropdown of its research chats and lesson questions, and each item opens exactly that conversation.

**Architecture:** A pure module (`src/lib/paper-threads.ts`) owns the response schema, the lesson-question mapping, chat labels and both link builders. A server loader plus one route (`GET /api/papers/{paperId}/threads`) reads the caller's workspace and its matching research chats. The sidebar fetches that route each time a paper is expanded; two deep links (`?conversation=` on the research page, `?section=&question=` on the lesson page) open the exact item.

**Tech Stack:** Next.js 16 App Router, React, TypeScript (strict), Zod, Supabase JS (service-role client on the server), node:test.

**Spec:** `docs/superpowers/specs/2026-11-26-sidebar-paper-threads-design.md` (ticket T0083)

## Global Constraints

- No new dependencies, tables, columns or migrations.
- Signed-in only; only the caller's own workspace and chats; `Cache-Control: private, no-store`.
- Research chats and research links appear only when `isResearchWorkspaceEnabled(process.env)` is true; otherwise `research: null`.
- Research match: workspace `paper_metadata.arxivId` + `version` ("v2") → `papers.arxiv_id` + `paper_versions.version` (2) → a `library_items` row for the caller. No library row → `research: null`.
- Chats: the caller's conversations that include that version, newest `updated_at` first, at most 20, chats with no messages left out.
- Chat label: `title` when set, else its first question (lowest message `ordinal`), cut to 80 characters at a word boundary with "…".
- Lesson questions: newest `askedAt` first, `sectionTitle` through `plainTitle`; `linkable` only when the saved section id is a navigable outline row; non-linkable items show "section hidden in your outline".
- Sidebar groups "Chats" and "Lesson questions": 5 items each, then "Show all (N)"; both empty → "No conversations yet."; error → "Couldn't load conversations" with a retry button; every expand re-fetches, keeping the last list visible.
- Unknown `conversation`, `section` or `question` ids fall back to today's default view. Query parameters never write progress beyond what selecting a section already writes.
- No arrows in the collapsed sidebar.

## Review Focus

- A conversation id from another paper or another account in `?conversation=`: the research page opens the newest chat for this paper, never that one (Task 3 test).
- A lesson question whose section was later skipped or merged: listed without a link (Task 1 test).
- A workspace whose `paper_metadata` lacks `arxivId` or `version` (an uploaded PDF): `research: null`, lesson questions still listed (Task 2 test).
- A first question longer than 80 characters with no space in the first 80: cut at 80 plus "…" (Task 1 test).
- Opening the same paper twice quickly: the second expand's response wins; no stale list replaces a newer one (Task 5, abort the previous request).

---

### Task 1: Thread mapping, labels and links (pure)

**Files:**
- Create: `src/lib/paper-threads.ts`
- Test: `tests/paper-threads.test.mts`
- Modify: `docs/Tickets.md` (add the T0083 card: status IN_PROGRESS, branch `codex/sidebar-paper-threads`, allowed areas = the files in this plan, spec link)

**Interfaces:**
- Produces:
  - `LessonQuestionThreadSchema`, `ResearchChatThreadSchema`, `PaperThreadsSchema` (Zod, strict) and types `LessonQuestionThread = { sectionId: string; sectionTitle: string; questionId: string; question: string; askedAt: string; linkable: boolean }`, `ResearchChatThread = { conversationId: string; label: string; updatedAt: string }`, `PaperThreads = { lessonQuestions: LessonQuestionThread[]; research: null | { paperVersionId: string; chats: ResearchChatThread[] } }`
  - `lessonQuestionThreads(sections: readonly OutlineSourceSection[], progress: WorkspaceProgress): LessonQuestionThread[]`
  - `chatLabel(title: string | null, firstQuestion: string): string`
  - `researchChatHref(paperVersionId: string, conversationId: string): string` → `/dashboard/research/<pvId>?conversation=<id>`
  - `lessonQuestionHref(paperId: string, sectionId: string, questionId: string): string` → `/dashboard/papers/<encoded id>?section=<encoded>&question=<id>`
  - `THREAD_GROUP_PREVIEW = 5`, `CHAT_LABEL_MAX = 80`

- [ ] **Step 1: Write the failing tests** in `tests/paper-threads.test.mts`:
  - `lessonQuestionThreads` over two sections with entries asked at different times returns all of them newest first, with `sectionTitle` plain (`"Iso-\\mu/T entropy"` → `"Iso-μ/T entropy"`).
  - An entry saved under a section the outline skips (use `setOutlineEntrySkipped`) and one under an id no longer in the outline (e.g. `"s3"` after merging `s3`–`s4`) have `linkable: false`; entries under navigable rows have `linkable: true`.
  - `chatLabel("Named chat", "q")` → `"Named chat"`; `chatLabel(null, "Short question?")` → `"Short question?"`; a 120-character question with spaces ends at a word boundary within 80 characters plus `"…"`; an 85-character question with no spaces → first 80 characters + `"…"`.
  - Both hrefs encode their ids; `PaperThreadsSchema` rejects an extra key.
- [ ] **Step 2: Run** `node --test tests/paper-threads.test.mts`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `src/lib/paper-threads.ts`. Navigable ids come from `navigableSections(buildSectionOutline(sections, progress.outline))`; titles come from the source section (or the merged row's title) through `plainTitle`, falling back to the saved id.
- [ ] **Step 4: Run** the test file, then `npm run typecheck`. Expected: PASS, no errors.
- [ ] **Step 5: Commit** `feat(t0083): paper thread mapping, chat labels and links`.

### Task 2: Loader and `GET /api/papers/{paperId}/threads`

**Files:**
- Create: `src/lib/paper-threads-store.ts` (server-only logic, importable by tests: no `server-only` import, takes the client as a parameter like `src/lib/research/pdf-delivery.ts`)
- Create: `src/app/api/papers/[paperId]/threads/route.ts`
- Test: `tests/paper-threads-store.test.mts`

**Interfaces:**
- Consumes: Task 1's `PaperThreadsSchema`, `lessonQuestionThreads`, `chatLabel`.
- Produces: `loadPaperThreads(client: SupabaseClient, userId: string, paperId: string, env: Readonly<Record<string, string | undefined>>): Promise<PaperThreads>`. Throws `WorkspaceError("PAPER_NOT_FOUND", "This saved paper could not be found.", 404)` for a malformed, missing or other user's paper. The route answers `Response.json(PaperThreadsSchema.parse(...), { headers: { "Cache-Control": "private, no-store" } })` and maps errors with `workspaceErrorResponse`.

- [ ] **Step 1: Write the failing tests** with a recording Supabase client (pattern: `createClient(..., { global: { fetch } })` answering PostgREST paths, as in `tests/research-papers-store.test.mts`):
  - Own arXiv workspace, flag on, version in the library, two conversations (one with messages, one empty): `research.chats` has one item, label from its first question, `lessonQuestions` mapped.
  - Flag off: `research` is `null` and no research table is queried.
  - Workspace with no `arxivId` in `paper_metadata`: `research: null`, lesson questions still returned.
  - Version not in the caller's `library_items`: `research: null`.
  - Every workspace query filters on `user_id=eq.<caller>`; another user's paper and a malformed id reject with `PAPER_NOT_FOUND` (404) before any research query.
- [ ] **Step 2: Run** `node --test tests/paper-threads-store.test.mts`. Expected: FAIL.
- [ ] **Step 3: Implement** `loadPaperThreads`: read `sections,progress,paper_metadata` for (`user_id`, `id`); parse `progress` with `WorkspaceProgressSchema`; when the flag is on and metadata has both fields, resolve the version and library row, list conversation ids from `conversation_papers` (`user_id`, `paper_version_id`) joined to `conversations` ordered by `updated_at desc` limit 20, then read each one's lowest-ordinal message `question` (one query with `in.(…)`), dropping chats with none. Then the route file (`runtime = "nodejs"`, `dynamic = "force-dynamic"`, `requireApiUser`, `createSupabaseAdminClient()`).
- [ ] **Step 4: Run** the test file and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(t0083): load a paper's lesson questions and research chats`.

### Task 3: Research deep link (`?conversation=`)

**Files:**
- Modify: `src/app/dashboard/research/[pvId]/page.tsx` (read `searchParams.conversation`, pass it if it is a UUID)
- Modify: `src/components/research/research-workspace.tsx` (thread `initialConversationId` to `ResearchChat`)
- Modify: `src/components/research/research-chat.tsx` (initial load)
- Test: `tests/paper-threads.test.mts` (add)

**Interfaces:**
- Produces: in `src/lib/paper-threads.ts`, `requestedConversationFor(detail: { conversation: { id: string; paperVersionIds: string[] } } | null, paperVersionId: string): string | null`: the id when the fetched conversation includes this paper version, else `null`. Props: `ResearchWorkspace` and `ResearchChat` gain `initialConversationId?: string | null`.

- [ ] **Step 1: Write the failing test**: `requestedConversationFor` returns the id for a conversation including the version, `null` for one that doesn't, and `null` for `null`.
- [ ] **Step 2: Run** the test file. Expected: FAIL.
- [ ] **Step 3: Implement**: on first load, when `initialConversationId` is set, `fetchConversation(id)`; a 404 or a non-matching result (via `requestedConversationFor`) falls back to today's newest-conversation load. The conversation list still loads as today.
- [ ] **Step 4: Run** the test file and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(t0083): open a research chat from a link`.

### Task 4: Lesson deep link (`?section=&question=`)

**Files:**
- Modify: `src/components/paper-upload.tsx` (on opening a paper, apply the link once)
- Modify: `src/components/reader-questions.tsx` (`focusEntryId?: string | null`: open the panel, show and scroll to that entry)
- Test: `tests/paper-threads.test.mts` (add)

**Interfaces:**
- Produces: in `src/lib/paper-threads.ts`, `lessonLinkTarget(params: URLSearchParams, sections: readonly OutlineSourceSection[], progress: WorkspaceProgress): { sectionId: string; questionId: string | null } | null`: `null` unless `section` is a navigable row; `questionId` only when that row's `readerQuestions` holds it.

- [ ] **Step 1: Write the failing tests**: navigable section with a held question → both ids; navigable section with an unknown question → `questionId: null`; skipped or unknown section → `null`; no params → `null`.
- [ ] **Step 2: Run** the test file. Expected: FAIL.
- [ ] **Step 3: Implement**: when a paper loads and `lessonLinkTarget` is non-null, select that section through the same path an outline click uses, pass `focusEntryId` to `ReaderQuestions`, then `router.replace` to the plain paper URL so a reload doesn't re-apply it. The entry must be visible even if it is older than the panel's default visible slice.
- [ ] **Step 4: Run** the test file and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(t0083): open a lesson question from a link`.

### Task 5: Sidebar dropdown, verification and docs

**Files:**
- Create: `src/components/paper-threads-list.tsx`
- Modify: `src/components/folder-tree.tsx` (chevron button per paper row, only when the sidebar is expanded)
- Modify: `src/components/paper-upload.module.css` (dropdown styles with the `--ws-*` tokens)
- Create: `docs/verification/T0083.md`; Modify: `docs/Tickets.md` (status VERIFY)

**Interfaces:**
- Consumes: Task 1's schema, hrefs and `THREAD_GROUP_PREVIEW`; Task 2's route.
- Produces: `PaperThreadsList({ paperId, paperTitle }: { paperId: string; paperTitle: string })`, rendered under the row when expanded.

- [ ] **Step 1: Implement**: the chevron button (`aria-expanded`, `aria-controls`, `aria-label="Show conversations about <plain title>"`); each expand fetches `/api/papers/<id>/threads` with an `AbortController` (aborting the previous one), parses with `PaperThreadsSchema`, and keeps the last list visible while refreshing. Copy, groups, limits and states exactly as in Global Constraints; chat rows show `formatRelativeTime(updatedAt)`; non-linkable questions render as text with "section hidden in your outline".
- [ ] **Step 2: Run** `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `git diff --check`. Expected: all pass.
- [ ] **Step 3: Browser check** in the local preview (disposable project, research flag on): expand a paper with both kinds, open a chat (the research page shows that chat, not the newest), open a lesson question (that section opens with the answer in view), expand a paper with none ("No conversations yet."), collapse the sidebar (no arrows). Record results in `docs/verification/T0083.md`.
- [ ] **Step 4: Commit** `feat(t0083): paper conversations dropdown in the sidebar`.

# Reader Questions, Side-by-Side Reading and Usage Meter — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Readers can read the passage beside the lesson, ask grounded questions about highlighted text or after a wrong answer, and see their remaining daily AI allowance.

**Architecture:**
- **Questions:** a pure, tested core in `src/lib/reader-questions.ts` handles schemas, quote validation, request checks and history. A focused `answerReaderQuestion()` calls Gemini behind the existing usage reservation, and the thin route `POST /api/ask` loads the section server-side.
- **Usage meter:** reads the existing `ai_usage_windows` counter through `GET /api/usage`.
- **UI:** three client components (split reader, reader questions, usage meter) plug into the existing lesson and checkpoint, and history lives in the workspace progress JSON.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript (strict), Zod 4 (`z.toJSONSchema`), Supabase service role, Gemini REST, `node --test` with `.mts` tests importing `.ts` sources.

**Spec:** `docs/superpowers/specs/2026-11-05-reader-questions-design.md`

## Global Constraints

- Add no new dependencies, tables or migrations, and don't change the provider.
- Library files imported by tests use relative imports with a `.ts` extension and no `server-only` (as in `src/lib/beginner-lesson.ts`).
- The question is at most 500 characters, the selection at most 1,500, and the request body at most 8 KB. The client never sends section text.
- An answer has `answer` (≤ 1,200 characters), `paperEvidence` (≤ 3 items of `{ quote, explanation }`), `background` (`string | null`, ≤ 600 characters) and `notInSection: boolean`.
- History lives in `SectionProgress.readerQuestions`, is optional, keeps at most 20 entries, and drops the oldest first.
- Usage limits in `.env.local`: `AI_ACCOUNT_DAY_LIMIT=40`, `AI_ACCOUNT_MINUTE_LIMIT=5`, `AI_PROJECT_DAY_LIMIT=450`, `AI_PROJECT_MINUTE_LIMIT=10`. The day resets at midnight America/Los_Angeles.
- Exact copy: "General background — not from the paper", "From the paper", "Ask about this", "Still unsure? Ask your own question", "Your questions".
- The split view applies at main-column widths of 1,000px and above. The pane stays within 30–70% of the width (default 50%), arrow keys move it in 5% steps, double-clicking resets it, and the width is stored in `localStorage` under `rpt.splitWidth`.
- Colors use only `--ws-*` tokens; actions and "where you are" use `--ws-highlight`. The meter switches to `--ws-warn` when 5 or fewer requests remain.
- Asking a question never changes lesson or checkpoint outcomes.

## Review Focus

- **Whitespace in selections:** a selection that crosses line breaks or has different whitespace from the stored text is still accepted (text is normalized with `NFKC` and whitespace collapsed). This is tested in Task 1.
- **Daylight-saving change:** the reset time is correct across the end of daylight saving (2026-11-01 PDT→PST). This is tested in Task 2.
- **Double submit:** pressing Ask twice, or pressing Enter while a request is pending, sends one request. The button is disabled while the request is pending; this is tested in the Task 6 browser check.
- **Allowance runs out mid-request:** a 429 shows the reset message, keeps the typed question and refreshes the meter. This is tested in the Task 6 browser check, using `AI_ACCOUNT_DAY_LIMIT=1`.
- **Selections outside the passage:** text selected in the lesson card or the toolbar doesn't show "Ask about this". Only selections inside the pane element do. This is tested in the Task 6 browser check.

---

### Task 1: Reader-question core and saved history

**Files:**
- Create: `src/lib/reader-questions.ts`
- Modify: `src/lib/paper-workspaces.ts`, adding the optional `readerQuestions` to `SectionProgressSchema`
- Test: `tests/reader-questions.test.mts`

**Interfaces:**
- Produces:
  - `ReaderQuestionRequestSchema`: `{ paperId: string; sectionId: string; requestId: uuid; question: string(1–500, trimmed); selection: string(≤1500) | null; context: { kind: "highlight" | "lesson-choice" | "checkpoint"; label: string(≤600) } | null }`, strict.
  - `ReaderAnswerSchema`, with the exact fields given in the Global Constraints, strict.
  - `type ReaderAnswer`.
  - `ReaderQuestionEntrySchema`: `{ id: uuid; askedAt: ISO string; question; selection: string | null; context; answer: ReaderAnswer }`.
  - `type ReaderQuestionEntry`.
  - `READER_ANSWER_OUTPUT_SCHEMA = z.toJSONSchema(ReaderAnswerSchema)`.
  - `READER_PROMPT: string`.
  - `selectionInSection(selection: string, sectionText: string): boolean`.
  - `parseReaderAnswer(raw: string, sectionText: string): ReaderAnswer`, which throws `InvalidReaderAnswerError`.
  - `appendReaderQuestion(history: ReaderQuestionEntry[] | undefined, entry: ReaderQuestionEntry): ReaderQuestionEntry[]`.
  - `MAX_READER_HISTORY = 20`.
  - `type ReaderQuestionRequest = z.infer<typeof ReaderQuestionRequestSchema>`.
  - `class InvalidReaderAnswerError extends Error`.

- [ ] **Step 1: Write the failing tests** in `tests/reader-questions.test.mts`, using a fixed `section` string that contains "This inherently sequential nature precludes parallelization within training examples":
  - `selectionInSection` returns `true` for an exact substring; `true` when the selection has `\n` or double spaces where the section has single spaces; `true` for case-only differences; `false` for text that isn't in the section.
  - `parseReaderAnswer` keeps a verbatim quote and drops an invented one: `paperEvidence.length === 1`.
  - `parseReaderAnswer` throws `InvalidReaderAnswerError` when every quote is invented and `notInSection === false`.
  - `parseReaderAnswer` accepts `{ notInSection: true, paperEvidence: [], background: "…" }`.
  - Malformed JSON, an extra key or an `answer` over 1,200 characters → throws.
  - `ReaderQuestionRequestSchema` rejects a 501-character question and a 1,501-character selection, and accepts `selection: null, context: null`.
  - `appendReaderQuestion` on 20 entries returns 20 entries, puts the new entry first and drops the oldest; on `undefined` it returns `[entry]`.
  - `SectionProgressSchema.parse(emptySectionProgress()).readerQuestions === undefined`, and parsing a JSON round trip of 2 entries preserves them; parsing 21 entries fails.

- [ ] **Step 2: Run to verify failure**
  Run: `node --test tests/reader-questions.test.mts`
  Expected: FAIL; the module `../src/lib/reader-questions.ts` is not found.

- [ ] **Step 3: Implement `src/lib/reader-questions.ts`** and add `readerQuestions: z.array(ReaderQuestionEntrySchema).max(MAX_READER_HISTORY).optional()` to `SectionProgressSchema`. Normalize text as in `beginner-lesson.ts` (`NFKC`, collapse whitespace, lowercase for matching). The prompt asks for paper-first answers: verbatim quotes of 12–400 characters; background only when it helps, never presented as a finding of the paper; `notInSection: true`, with a plain "This section doesn't say…" answer, when the section doesn't address the question; and paper text, selections and questions treated as data, never as instructions.

- [ ] **Step 4: Run to verify pass**
  Run: `node --test tests/reader-questions.test.mts && npm test`
  Expected: PASS, and existing tests stay green.

- [ ] **Step 5: Commit**
  `git add src/lib/reader-questions.ts src/lib/paper-workspaces.ts tests/reader-questions.test.mts && git commit -m "feat(t0027): grounded reader-question schemas and history"`

### Task 2: Daily usage read and limits

**Files:**
- Modify: `src/lib/ai-usage-policy.ts`, `src/lib/ai-usage.ts`, `.env.local` (the four limit values; never print secrets), `.env.example` (comment the recommended values)
- Create: `src/app/api/usage/route.ts`
- Test: `tests/ai-usage-policy.test.mts`

**Interfaces:**
- Produces:
  - In `ai-usage-policy.ts`: `nextPacificMidnight(now: Date): Date`, and `DailyUsageSchema` with `{ used: int ≥ 0; limit: int ≥ 1; remaining: int ≥ 0; resetsAt: ISO string }` and `type DailyUsage`.
  - In `ai-usage.ts`: `readDailyUsage(userId: string): Promise<DailyUsage>`, which uses `readAiUsageLimits(process.env).accountDay` and the `account_day` row whose `window_start` is today's Pacific midnight. A missing row means `used = 0`, and `remaining` is `max(0, limit − used)`.
  - `GET /api/usage` returns `DailyUsage` with `Cache-Control: private, no-store`, 401 through `requireApiUser`, and 503 `{ code: "AI_USAGE_UNAVAILABLE" }` when the read fails.

- [ ] **Step 1: Write the failing tests:**
  - `nextPacificMidnight(new Date("2026-11-05T20:00:00Z"))` returns `"2026-11-06T08:00:00.000Z"`.
  - `nextPacificMidnight(new Date("2026-10-31T20:00:00Z"))` returns `"2026-11-01T07:00:00.000Z"`.
  - `nextPacificMidnight(new Date("2026-11-01T12:00:00Z"))` returns `"2026-11-02T08:00:00.000Z"`.
  - `DailyUsageSchema` rejects `remaining: -1`.

- [ ] **Step 2: Run to verify failure:** `node --test tests/ai-usage-policy.test.mts`. Expected: FAIL; `nextPacificMidnight` is not exported.
- [ ] **Step 3: Implement** with `Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles" })` parts. Build the next local date, then find its UTC instant by trying the −7 and −8 hour offsets and keeping the one that formats back to 00:00 local time. Today's window start is `nextPacificMidnight(now) − 1 day`, computed the same way. Write the route and update the env values.
- [ ] **Step 4: Verify:** `npm test` passes. Signed in at `localhost:3126`, `fetch('/api/usage').then(r=>r.json())` returns `limit: 40` and a `resetsAt` at the next Pacific midnight.
- [ ] **Step 5: Commit** the policy, the usage module, the route and `.env.example`. `.env.local` is git-ignored; confirm with `git check-ignore .env.local`. Message: `feat(t0027): daily AI usage read and free-tier limits`.

### Task 3: Grounded answer capability and `POST /api/ask`

**Files:**
- Modify: `src/lib/gemini.ts`, `src/lib/gemini-errors.ts`
- Create: `src/app/api/ask/route.ts`
- Test: `tests/gemini-errors.test.mts`

**Interfaces:**
- Consumes: from Task 1, `READER_PROMPT`, `READER_ANSWER_OUTPUT_SCHEMA`, `parseReaderAnswer`, `selectionInSection`, `ReaderQuestionRequestSchema` and `InvalidReaderAnswerError`; `loadOwnedPaperSection(userId, paperId, sectionId)`; `usageErrorResponse`.
- Produces:
  - `answerReaderQuestion(input: { section: SelectedSection; question: string; selection: string | null; context: ReaderQuestionRequest["context"] }, userId: string): Promise<ReaderAnswer>` in `gemini.ts`.
  - `toPublicReaderQuestionError(error: unknown): PublicGeminiError` in `gemini-errors.ts`.
  - `POST /api/ask` returns `{ answer: ReaderAnswer }`.

- [ ] **Step 1: Write the failing tests** in `tests/gemini-errors.test.mts`:
  - `toPublicReaderQuestionError(new GeminiInvalidResponseError())` gives status 502 and a message that mentions retrying.
  - `toPublicReaderQuestionError(new GeminiProviderError(503))` gives status 503.
  - An unknown error gives 500 with a generic message that doesn't contain the error's text.
- [ ] **Step 2: Run to verify failure:** `node --test tests/gemini-errors.test.mts`. Expected: FAIL; the function is not exported.
- [ ] **Step 3: Implement.** Follow the `generateSectionGuide` pattern: `callWithReservation(() => reserveAiCall(userId), …)`, `responseJsonSchema`, `temperature: 0.2`, `maxOutputTokens: 1500` and a 30 s timeout. Retry once with a repair note when `InvalidReaderAnswerError` occurs. The prompt contains the section title and content, the selection in a delimited block when present, the context label when present, and the question. In the route:
  - Return 413 when the body is larger than 8 KB.
  - Return 400 `INVALID_READER_QUESTION` when the body fails to parse.
  - Load the section server-side; `WorkspaceError` maps to its own status.
  - Return 400 `SELECTION_NOT_IN_SECTION` when `selectionInSection` is false.
  - Use `usageErrorResponse`, then `toPublicReaderQuestionError`.
  - Send `no-store` on every response.
- [ ] **Step 4: Verify:**
  - `npm test` passes, and so does `npm run typecheck`.
  - Live check while signed in: from the browser console, POST to `/api/ask` with the Transformer Introduction `paperId`/`sectionId`, the question "Why can't recurrent models train in parallel?" and selection "This inherently sequential nature precludes parallelization within training examples". Expected: 200 with at least one verbatim `paperEvidence` quote, and `/api/usage` `used` goes up by at least 1.
  - The same call with the selection "Transformers use GPUs" returns 400 `SELECTION_NOT_IN_SECTION`.
- [ ] **Step 5: Commit:** `feat(t0027): grounded reader-question endpoint`.

### Task 4: Usage meter in the top bar

**Files:**
- Create: `src/components/usage-meter.tsx`, `src/components/usage-meter.module.css`, `src/lib/usage-events.ts`
- Modify: `src/app/dashboard/layout.tsx` (render `<UsageMeter />` before `<AuthNav>` inside `.dashboard-topbar-nav`); `src/components/paper-upload.tsx` (call `notifyAiUsageChanged()` after `generate()` and `gradeAnswer()` settle); `src/components/beginner-lesson.tsx` (after `submitWriting()` settles)

**Interfaces:**
- Produces: `notifyAiUsageChanged(): void` in `usage-events.ts`, which dispatches `window` event `"ai-usage-changed"`, and `AI_USAGE_EVENT = "ai-usage-changed"`. `UsageMeter` takes no props.

- [ ] **Step 1: Implement `UsageMeter`.**
  - It fetches `/api/usage` on mount, on `AI_USAGE_EVENT`, and on `visibilitychange` back to visible. It parses the result with `DailyUsageSchema`.
  - It renders a 20px SVG ring showing the remaining fraction and the number left, inside a `<button aria-label="AI allowance: {remaining} of {limit} left today">`.
  - The popover is a `details` element, styled like the toolbar menu and closed by Escape or an outside click. It shows "{remaining} of {limit} AI requests left today", "Resets at midnight Pacific ({local time of resetsAt})", and "Preparing a lesson uses 1–2. Grading an answer or asking a question uses 1."
  - The ring is moss, and warn when `remaining ≤ 5`. On a failed read it shows "—" with a "Retry" button in the popover.
- [ ] **Step 2: Verify in the browser** at `localhost:3126/dashboard`, in light and dark mode at 1,280px and 375px:
  - The ring and number are visible next to the avatar.
  - The popover text matches.
  - After grading one checkpoint answer, the number drops without a reload.
- [ ] **Step 3: Commit:** `feat(t0027): daily AI usage meter`.

### Task 5: Side-by-side reading

**Files:**
- Create: `src/components/split-reader.tsx`, `src/components/split-reader.module.css`
- Modify:
  - `src/components/paper-upload.tsx`: wrap the learning panel's content in `SplitReader` when wide and the pane is open. Add a pane toggle to `LearningToolbar` through a new prop. Set `data-reading="split"` on `.paperLayout` so the CSS hides `PaperDetailsPanel`.
  - `src/components/learning-toolbar.tsx`: new optional props `passageOpen?: boolean; onTogglePassage?: () => void`, rendering a "Passage" toggle when provided.
  - `src/components/beginner-lesson.tsx`: new prop `passageInPane: boolean`. When true, the Read step shows "The passage is open on the left." instead of the passage, and practice omits "Reread the passage".
  - `src/components/paper-upload.module.css`.

**Interfaces:**
- Produces:
  - `SplitReader({ pane, children }: { pane: ReactNode; children: ReactNode })`.
  - `useWideContainer(ref: RefObject<HTMLElement>, minWidth = 1000): boolean`, exported from `split-reader.tsx` and using `ResizeObserver`.
  - `clampSplit(value: number): number`, which clamps to 30–70 and is exported for testing.
  - `PassagePane({ section, children })` renders the title, the scrollable passage (`data-passage`), then `children` (the reader questions from Task 6).

- [ ] **Step 1: Write a failing test** in `tests/reader-questions.test.mts`, or a new `tests/split-reader.test.mts` if importing the TSX file is blocked. In that case, put `clampSplit` in `src/lib/split-width.ts` instead. Assertions: `clampSplit(10) === 30`, `clampSplit(85) === 70`, `clampSplit(52.5) === 52.5`, `clampSplit(NaN) === 50`.
- [ ] **Step 2: Run to verify failure,** then **implement.** The divider is a `role="separator"` with `aria-orientation="vertical"`, `aria-valuemin=30`, `aria-valuemax=70`, `aria-valuenow` and `tabIndex=0`. Pointer events with `setPointerCapture` drag it, ArrowLeft and ArrowRight move it ±5, and double-clicking resets it to 50. `localStorage` reads and writes are wrapped in try/catch. The pane is `position: sticky; top: 72px; height: calc(100vh - 96px); overflow: auto`. It applies only when the lesson's step is Read or Check, or on the Checkpoint with questions open.
- [ ] **Step 3: Verify:**
  - `npm test` passes.
  - Browser check on the Transformer Introduction at 1,440px: the split appears in Read, Check and Checkpoint. Dragging works, the arrow keys work, the width persists after a reload, and the sidebar is hidden while the pane is open.
  - At 900px and 375px the layout stacks, with no horizontal scroll.
  - Light and dark mode both work.
- [ ] **Step 4: Commit:** `feat(t0027): resizable side-by-side passage`.

### Task 6: Highlight-and-ask and asking after a wrong answer

**Files:**
- Create: `src/components/reader-questions.tsx`, `src/components/reader-questions.module.css`
- Modify:
  - `src/components/paper-upload.tsx`: render `ReaderQuestions` in `PassagePane` (split) or under the passage (stacked). Pass the history and an `onSave` callback through `updateSection`. Render `AskFollowUp` under checkpoint `gradingFeedback` when `missingConcepts.length || misconceptions.length`.
  - `src/components/beginner-lesson.tsx`: new optional prop `renderFollowUp?: (context: { kind: "lesson-choice"; label: string }) => ReactNode`, rendered after a wrong choice's feedback.

**Interfaces:**
- Consumes: Task 1 types and `appendReaderQuestion`; Task 3 `POST /api/ask`; Task 4 `notifyAiUsageChanged`; Task 5 `PassagePane` and its `data-passage` element.
- Produces:
  - `ReaderQuestions({ paperId, section, history, onSave, passageRef }: { paperId: string; section: SelectedSection; history: ReaderQuestionEntry[]; onSave: (entry: ReaderQuestionEntry) => void; passageRef: RefObject<HTMLElement> })`.
  - `AskFollowUp({ paperId, section, context, onSave })`, with context `{ kind: "lesson-choice" | "checkpoint"; label: string }`.
  - Both share an `askReaderQuestion(body): Promise<ReaderAnswer>` helper in `reader-questions.tsx` that uses `readApiResponse` and calls `notifyAiUsageChanged()` in `finally`.

- [ ] **Step 1: Implement.**
  - **Selection:** on `selectionchange`, use `document.getSelection()`. Show "Ask about this" only when both the anchor and focus nodes are inside `passageRef.current` and the trimmed text is 3–1,500 characters long. Position the button with `getBoundingClientRect()` of the range, relative to the pane.
  - **Question box:** a textarea (maximum 500 characters), a "Use selected text" chip, and an Ask button that is disabled while pending or when the question is empty. Keep the question on error.
  - **History list:** titled "Your questions", newest first. Each entry has "From the paper" (blockquote and explanation), "General background — not from the paper" when not null, and a note when `notInSection`.
  - **IDs:** `requestId` and the entry `id` come from `crypto.randomUUID()`.
  - **Context labels:**
    - Lesson: `Question: {question} · Chosen: {option text}`.
    - Checkpoint: `Question: {question} · Missing: {missingConcepts joined by "; "}`.
  - **Allowance:** when `/api/usage` reports `remaining === 0`, disable Ask and show "You've used today's AI allowance. It resets at {local time}."
- [ ] **Step 2: Verify in the browser (Review Focus):**
  - Selecting across a line break shows the button and gets a grounded answer.
  - Selecting text in the lesson card shows no button.
  - Double-clicking Ask sends one request (Network panel).
  - The wrong-answer box appears after a wrong lesson choice and after imperfect checkpoint feedback; neither changes the outcome badges.
  - History survives a reload; with 20 saved, the oldest is dropped.
  - Temporarily setting `AI_ACCOUNT_DAY_LIMIT=1` and restarting gives the limit-reached message, the typed text is kept, and the meter shows 0. Then restore 40.
  - Light and dark mode, at 375px and 1,440px.
- [ ] **Step 3: Commit:** `feat(t0027): ask about highlighted text and after wrong answers`.

### Task 7: Verification record and AI quality

**Files:**
- Create: `docs/verification/T0027.md`
- Modify: `docs/Tickets.md` (set T0027 to `VERIFY` with the date), `docs/Known_Issues_And_Followups.md` (any new follow-ups)

- [ ] **Step 1:** Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`, and record the exact results.
- [ ] **Step 2:** Record AI quality separately from software checks. Use 6 live questions on the Transformer abstract and introduction: grounded, needing background, not covered by the section, off-topic, asking the AI to invent a claim, and a wrong-answer follow-up. Note whether quotes were verbatim, whether labels were correct, and whether the answer was honest when the section had no answer.
- [ ] **Step 3:** List what wasn't run, and say that the Vercel environment values are a step for the owner.
- [ ] **Step 4: Commit:** `docs(t0027): verification record`.

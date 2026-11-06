# Reader questions, side-by-side reading, and a daily usage meter — design

- **Date:** 2026-11-05
- **Ticket:** T0027 (`codex/t0027-reader-questions`)
- **Status:** Approved in chat by the owner on 2026-11-05; this written spec awaits owner review.
- **Builds on:** T0026 beginner lessons and the learning-page redesign (`docs/verification/Learning_UI_Redesign.md`).

## Goal

Make reading easier and let a beginner get unstuck by asking about the paper, without giving up grounding or exceeding the Gemini free tier.

1. On wide screens, read the passage beside the lesson, with a divider you can drag.
2. Highlight part of the passage and ask a question about it.
3. After a wrong answer, ask your own follow-up question.
4. See how much of today's AI allowance is left.

## Decisions made with the owner

| Topic | Decision |
| --- | --- |
| Reading layout | Side by side on wide screens with a draggable divider; stacked on narrow screens |
| Answer grounding | The paper comes first, with exact quotes. Plain-language background is allowed but always labeled "General background — not from the paper". When the section doesn't cover something, the answer says so |
| History | Saved per section with the paper, keeping the last 20 questions |
| Allowance | 40 AI requests per account per day, one pool shared by lessons, grading, and questions. Project limits are 450 per day and 10 per minute; account limit is 5 per minute |

## Out of scope

Multi-turn chat or memory between questions, questions across sections or papers, highlighting inside rendered PDF pages, per-feature quotas, analytics, notifications, or a new model provider.

## Free-tier basis

Google no longer publishes per-model limits in its documentation; AI Studio's rate-limit page is authoritative. Third-party guides from 2026 give about 500 requests per day and about 10 per minute for the Flash-Lite free tier, **per project** (not per key). The project caps of 450 per day and 10 per minute leave headroom under that. At 40 per account, about 11 people can be fully active each day.

What counts as one request: one outbound Gemini call, which includes automatic retries. In practice, preparing a lesson takes 1–2 requests, and grading one answer or answering one reader question takes 1.

## Architecture

The design follows the existing pattern: a focused AI function, a schema-validated structured result, server-side context, and the usage reservation already in place. There is no new framework, dependency, provider, or database table.

```
Passage selection / wrong-answer box
        │  { paperId, sectionId, question, selection?, context? }
        ▼
POST /api/ask ── requireApiUser ── loadOwnedPaperSection (server owns the text)
        │                          validate the selection is in the section
        ▼
answerReaderQuestion()  ──  reserveAiCall (existing limits)  ──  Gemini (JSON schema)
        │  parse + validate: every quote must be in the section; drop the rest
        ▼
{ answer }  ──►  client appends to SectionProgress.readerQuestions (≤ 20) ──► existing autosave

GET /api/usage ── requireApiUser ── read ai_usage_windows(account_day, today PT) ──► { used, limit, resetsAt }
```

### Units

| Unit | Purpose | Depends on |
| --- | --- | --- |
| `src/lib/reader-questions.ts` | Zod request, answer and history schemas; `parseReaderAnswer(raw, sectionText)`, which keeps only verbatim quotes; `selectionInSection()`; the prompt text; `appendReaderQuestion()` with the 20-item cap | zod |
| `answerReaderQuestion()` in `src/lib/gemini.ts` | One Gemini call with the structured schema, inside `callWithReservation`; one repair retry, the same as guides | reader-questions, ai-usage |
| `src/app/api/ask/route.ts` | Authenticates, bounds the request size, loads the owned section, checks the selection, maps errors (usage → 429/503) | gemini, paper-workspaces-store |
| `src/lib/ai-usage.ts` → `readDailyUsage(userId)` | Service-role read of today's `account_day` count, returning used, limit and the next Pacific midnight | supabase-admin, ai-usage-policy |
| `src/app/api/usage/route.ts` | `GET` endpoint; `no-store` | ai-usage |
| `src/components/usage-meter.tsx` | Ring icon in the top bar, with a popover; refreshes on mount and on an `ai-usage-changed` window event | — |
| `src/components/reader-questions.tsx` | The "Ask about this" selection button, the question box, and the list of answers | reader-questions |
| `src/components/split-reader.tsx` | Two-pane layout with a pointer- and keyboard-resizable divider; width kept in `localStorage` as a per-viewer convenience | — |

### Answer schema (validated before use)

```ts
{
  answer: string,                 // plain language, ≤ 1,200 chars
  paperEvidence: { quote: string, explanation: string }[], // ≤ 3; quote must be verbatim in the section
  background: string | null,      // labeled general knowledge, ≤ 600 chars
  notInSection: boolean           // true when the section does not address the question
}
```

Quotes that aren't verbatim are dropped rather than failing the whole answer. If no grounded content is left and `notInSection` is false, the answer is rejected as invalid; the repair retry runs once, and then the user sees an error with Retry. When `notInSection` is true, the answer must say so plainly and may still offer labeled background.

### Saved history

`SectionProgressSchema.readerQuestions` is optional, so existing saved progress still loads. It holds an array of at most 20 entries `{ id, askedAt, question, selection | null, context: { kind: "highlight" | "lesson-choice" | "checkpoint", label } | null, answer }`. Older entries are dropped first. Asking a question never changes lesson or checkpoint outcomes; an answer that was wrong is still marked for review.

### Request limits

The question can be up to 500 characters and the selection up to 1,500. The request body can be up to 8 KB. Section text is never accepted from the client.

## User experience

### Side-by-side reading
- Applies at main-column widths of 1,000px and above, in the Read and Check steps and on the Checkpoint. The passage pane is on the left; it's sticky, takes the full height under the toolbar, and scrolls on its own. The lesson is on the right.
- The divider is a `role="separator"` with `aria-valuenow` and is focusable; the arrow keys move it in 5% steps. The pane stays between 30% and 70% of the width, defaulting to 50%. Double-clicking the divider resets it.
- While the passage pane is open, the "About this paper" sidebar is hidden. A toolbar toggle hides the pane. Below 1,000px the layout stacks as it does today.

### Highlight and ask
- Selecting text inside the passage shows a small "Ask about this" button near the selection. Clicking it opens the question box with the selection quoted. Keyboard and touch users can use the "Ask a question" box under the passage, which offers "Use selected text" when there is a selection.
- Answers appear in "Your questions" under the passage, newest first. Each answer has three parts: "From the paper" (quotes with explanations), "General background — not from the paper" (when present), and a plain note when the section doesn't cover the question.

### Asking after a wrong answer
- After a wrong lesson answer, a "Still unsure? Ask your own question" box appears; the question text and the chosen option go with the question automatically.
- On the checkpoint, the same box appears when graded feedback lists missing concepts or misconceptions.

### Usage meter
- A small ring appears in the dashboard top bar, next to the avatar, with an accessible label such as "AI allowance: 32 of 40 left today". Its popover explains when the allowance resets (midnight Pacific) and what costs a request.
- It uses the moss highlight color and turns to the warn color when 5 or fewer requests remain.
- When the allowance is used up, the ask boxes are disabled with a message giving the reset time. A 429 response from any AI route also refreshes the meter.

## Error handling

| Situation | Response |
| --- | --- |
| Not signed in | 401, through the existing `requireApiUser` |
| Section not owned or not found | 404 |
| Selection not in the section, or input too long | 400, with a plain message |
| Usage limit reached | 429, using the existing message; the meter refreshes |
| Usage controls unavailable | 503 |
| Gemini error or invalid output after repair | 502/503, with Retry; the question text is kept |
| Usage read fails | The meter shows "—" with a retry; AI features are unaffected |

## Configuration

`.env.local`: `AI_ACCOUNT_DAY_LIMIT=40`, `AI_ACCOUNT_MINUTE_LIMIT=5`, `AI_PROJECT_DAY_LIMIT=450`, `AI_PROJECT_MINUTE_LIMIT=10`. The owner applies the same values in Vercel; this ticket does not change any deployed environment.

## Testing

- **Unit (`node --test`):** quote validation (verbatim quotes kept, invented ones dropped, whitespace normalized); rejection when nothing is grounded; the selection-in-section check; request bounds; the history cap and ordering; old progress without `readerQuestions` still loading; computing the next Pacific reset time; parsing the usage response.
- **Route-level:** the 401, 400, 404 and 429 mappings, with the provider mocked where the existing test style allows.
- **Browser:** the split view and divider (pointer and keyboard), at 375px and 1,280px, in light and dark mode; highlight and ask; both wrong-answer paths; the meter updating after each AI action; the limit-reached state, simulated by lowering the local limit; persistence after a reload.
- **AI quality, recorded separately:** questions on the Transformer abstract and introduction. Each case checks whether an answer is grounded, a correctly labeled answer the section doesn't support, an off-topic question, and a request to invent a claim.

## Risks

- A reader can spend the shared allowance on questions and have none left for grading. The meter makes this visible. A separate quota for questions was considered and deferred.
- Selection positions differ across browsers; the selection is checked by text, not by position.
- Background explanations can still contain general-knowledge errors; the label tells the reader the text isn't from the paper.

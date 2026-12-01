# QA run: generating every unit of Attention Is All You Need

- **Date:** 2026-11-30, run by Claude at the owner's request: "use ai calls for every single section … act as a QA tester and find any bugs that come with generating all the sections".
- **Build:** local `main` at `578690e` (T0092–T0101). Dev server on 127.0.0.1:3130, disposable test database, signed-in test account.
- **Paper:** arXiv 1706.03762v7, 28 units.
- **AI budget:**
  - The local `AI_ACCOUNT_DAY_LIMIT` was raised from 40 to 150 for the run, with the owner's approval, and set back to 40 afterwards.
  - The app counted 66 calls for this run (86 for the day).
  - About 14 extra direct Gemini calls replayed failures to find their causes; the app's counter doesn't include them.

## Method

1. **Lessons:** `POST /api/guides` for all 28 units, one at a time, about 13 s apart (the account limit is 5 calls a minute). The body was the one the app sends: `{paperId, sectionId, requestId, regenerate}`, with `regenerate: true` where a lesson already existed.
2. **Questions:** `POST /api/questions` for all 28 units, the same way.
3. **Automated checks** on every response: status, suitability, term, topic and figure counts, four distinct question types, raw LaTeX in fields the UI prints as text, and control characters.
4. **Replays:** each failure was replayed with the app's exact prompt and validation code (`buildGuideParts` / `parseGeneratedUnitLesson`, and the question prompt taken from `gemini.ts`) to see why it was rejected.
5. **On screen:** the Background step, quick checks, the checkpoint and research questions in the browser.

## Results

| | Lessons | Questions |
| --- | --- | --- |
| Succeeded on the first request | 24 of 27 asked (unit 1 ran separately and succeeded) | 25 of 28 |
| Failed | 1 (`3. Abstract`, 502 `GEMINI_INVALID_RESPONSE`) | 3 (`3.4`, `5.1`: 502 `GEMINI_INVALID_RESPONSE`; `6.2`: 503 `GEMINI_RATE_LIMITED`) |
| Declined without an AI call | 2 (`5 Training`, `5.4 Regularization`: under 80 characters) | 0 (see B4) |
| A single retry ("Try again") | succeeded | all 3 succeeded |
| Time per request | 4–16 s | 3–4 s |

## Bugs found

| ID | Severity | Bug | Evidence | Cause | Suggested fix |
| --- | --- | --- | --- | --- | --- |
| F156 | High | **Question text loses LaTeX commands to control characters.** | 3.2.1's research question is stored as `…held at <U+000C>rac{1}{<U+000A>d_{k}}…`. On screen: "\frac{1}{↵d_{k}}". | The model writes `\frac` with one backslash. `JSON.parse` turns `\f` into a form feed, and `\b`, `\t`, `\n` and `\r` are mangled the same way. Lessons repair this with `restoreUnescapedLatex` (T0089). `parseGeneratedQuestions` (`question-generation.ts:22`) uses plain `JSON.parse`. `grading.ts:56` does too (suspected, not tested). | Export `restoreUnescapedLatex` from `beginner-lesson.ts` and apply it in the question and grading parsers. |
| F157 | High | **Question generation fails at random**, about 1 section in 10 to 14, so the learner sees an error and the call is wasted. | In the run: 3.4 and 5.1 (2/28). A replay reproduced it once in 12: `questions.3.expectedConcepts: expected >=2 items`. A retry passed. | `GEMINI_QUESTION_OUTPUT_SCHEMA` (`questions.ts:88-89`) has no `minItems` for `expectedConcepts` or `gradingRubric`, but the Zod schema requires at least 2. Questions also get no repair retry for invalid output; only 5xx responses are retried. | Add `minItems`/`maxItems` that match Zod. Consider a single repair retry, as lessons have. |
| F158 | Medium | **A lesson fails when the model invents one vocabulary term.** | Abstract: 502 after both attempts. The replay showed the rejection "Vocabulary must occur in the section." for the term "Encoder-decoder", while the text says "an encoder and a decoder". The repair attempt passed in the replay. | `groundLesson` (`beginner-lesson.ts:189`) rejects the whole lesson if any one term in `essentialTerms` or `moreTerms` is missing from the text. | Drop terms that don't occur, especially `moreTerms`. Fail only when no essential term is left. |
| F159 | Medium | **Graded questions are generated for units with nothing to learn.** | "Front matter" (the reproduction-permission notice): "How does Google condition the general permission it grants to reproduce tables and figures…?" The title and author unit: questions about author contributions. "5 Training" (*"This section describes the training regime for our models."*) and "5.4 Regularization" (one heading line): 4 questions each. | Lessons refuse text under 80 characters, and the model marked the title unit unsuitable. `/api/questions` has neither check. The course outline also lists "Front matter" and the title/author block as units 1–2. | Apply the same suitability gate to questions (at least the 80-character rule; ideally reuse the lesson's `suitable=false`). Leave front matter and author blocks out of the course outline. |
| F160 | Medium | **Raw LaTeX shows in lessons and checkpoints.** T0101 fixed only passages and vocabulary quotes. | On screen: Background "Why this paper needs it" shows `PE_{(pos,2i)}=sin(pos/10000^{2i/d_{\text{model}}})`. Checkpoint 3.2.1: "…depends on the dimension d_{k}…". 31 lesson fields and 23 question fields contain LaTeX. | `unit-lesson.tsx:50` (`topic.neededFor`), `:31` (check questions and options), the checkpoint question, hint and rubric, and research questions all print plain text. | Render those fields with `PassageText`, or the research `MathText`, after F156. |
| F161 | Low | **Validation failures are never logged.** | Neither failure reason appeared in the server log; finding them took offline replays. | `generateSectionGuide` (`gemini.ts:199`) and the question path catch errors without logging. | Log the failing schema path and rule (no paper text) with `console.warn`. |
| F162 | Low | **The Abstract's stored text ends with a stray ` \|`.** | `/api/papers/:id`: the Abstract content ends with `"\n\n \|"`. | A LaTeXML table cell after the abstract becomes a lone cell line. | Strip trailing empty cell lines when a paper is loaded (as F141 does), or at import. |

## Observed, not confirmed

- **Figures shown without an explanation in 3.2.2 and 3.2.3.**
  - 3.2.1 explains Figure 2, but 3.2.2 shows a figure with no explanation, and so does 3.2.3.
  - The cause wasn't replayed: it needs the image request.
  - It may be a model note that failed its quote check and was dropped silently.
  - The unexplained SVG figures in "Attention Visualizations" are expected (T0091).
- **Provider rate limit on questions.**
  - `6.2` got 503 `GEMINI_RATE_LIMITED`, most likely because my replays ran at the same time.
  - The question route retries only 5xx responses, so a provider 429 reaches the learner as an error at once; Retry works.

## Worked as intended

- Every unit eventually got a lesson and questions.
- Each question set had exactly four distinct types (understanding, mechanism, application, critique).
- "5 Training" and "5.4 Regularization" were declined for lessons without spending an AI call.
- The title unit's lesson was correctly marked as having nothing to teach.
- "Prepare lesson" and "Start checkpoint" reuse a saved result without a new AI call (448 ms).
- T0101 math renders in every passage checked.
- No duplicate terms within a lesson.

## Left in the test account

- New lesson versions for units 2–30 and question sets for all 28 units.
- The 3.5 lesson and 3.2.1 checkpoint are now selected in that unit's progress, from opening them on screen.
- Nothing in production changed.

## Re-check after the fixes (2026-12-01)

- **Setup:** local `main` `24ce139` (T0092–T0107), then the T0108 branch, at 127.0.0.1:3130. Test database, signed-in test account, normal limit of 40 a day.
- **AI calls:** 9 app calls (the usage counter read 9): 6 regenerations, 2 more 3.2.3 lessons for T0108, and 1 grade.

| Check | Fix | Result |
| --- | --- | --- |
| Questions for Front matter and "5 Training" | T0103 (F159) | PASS: both `422 SECTION_NOT_SUITABLE`; usage stayed at 0 |
| Abstract's stored text | T0103 (F162) | PASS: ends "…with large and limited training data." with no ` \|` |
| Abstract lesson, regenerated | T0103 (F158) | PASS: 200 on the first attempt, 5.2 s (it failed twice in the QA run) |
| 3.2.1 questions, regenerated | T0102 (F156) | PASS: 200, no control characters, LaTeX intact. Saved as version 2, replacing the corrupted stored research question. On screen, the research question's d_k renders as math |
| 3.4 and 5.1 questions, regenerated | T0102 (F157) | PASS: 200 on the first attempt each (both failed in the QA run) |
| Grading a 3.2.1 answer | T0102 (F156) | PASS: 200, 2 / 2, no control characters |
| 3.2.2 lesson, regenerated | QA note on figures | Figure 2 explained |
| 3.2.3 lesson, regenerated | QA note on figures | Figure 2 not explained; cause found and fixed in T0108 (F164) |
| Server log | T0103 (F161) | No validation failures in this run, so the new warnings were not triggered |

**Not re-checked here:** Stop during generation (T0098), saving a PDF (T0107's lazy client), VoiceOver and forced colours.

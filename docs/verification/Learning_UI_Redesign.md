# Learning page redesign — verification

Not a roadmap ticket. On 2026-11-05 the owner asked directly for a simpler, more intuitive learning UI that keeps all existing functionality. The design was approved in chat before implementation. Built on `codex/t0026-beginner-lessons` on top of the uncommitted T0026 work. Presentation and wording changed; no API, schema, persistence, or lesson-logic changes.

## What changed and why

| Friction | Law(s) | Change |
| --- | --- | --- |
| The passage appeared up to three times (original-paper block, Read step, under the questions) | Cognitive load | Shown once, in the Read step; later only behind "Reread the passage". The original paper (text or PDF) moved behind an "Original paper" toggle in the toolbar; older guides open it by default |
| Three navigation systems: view tabs, a separate 30-item section select, and the old step bar | Jakob, Hick | One `LearningToolbar`: previous/next section, section select with "n of N", a Lesson/Checkpoint toggle, "Original paper", and a ⋯ menu. The old step bar shows only for older saved guides |
| Up to six identical buttons per step | Hick, Von Restorff | One filled main button per card; help and skip are text links; the rest are outlined |
| Plain numbered step list | Goal-gradient, Zeigarnik | A four-segment progress bar (Words, Read, Check, Recap); finished steps are marked and can be clicked to go back |
| Both questions and their feedback stacked on one screen | Miller | One question per card with a question 1 / question 2 / your words pager; "Next question" moves on |
| Small radio inputs | Fitts | Full-width option cards; after checking, each option is marked "Supported by the passage", "Your choice · not supported", or "Not supported" with its explanation (no red) |
| Recap was a run of sentences | Peak-End, Similarity | Status badges per item (on your own, with help, marked for review, skipped) and a highlighted next step |
| Saved versions and regeneration in a long disclosure | Tesler | Moved into the ⋯ menu with an AI-allowance note |
| Empty states with a lone button beside a select; the checkpoint lock said to read first but offered nothing to click | Cognitive load | Start cards for the lesson and the checkpoint, with a sentence on what to expect; the locked checkpoint links to the lesson |

Copy: "Prepare reading guide" → "Prepare lesson" (resolves F023); version controls renamed lesson/checkpoint; the confirmation dialog says "lesson"/"checkpoint" version.

## Files

- New: `src/components/learning-toolbar.tsx`, `src/components/learning-toolbar.module.css`
- Rewritten: `src/components/beginner-lesson.tsx`, `src/components/beginner-lesson.module.css`
- Modified: `src/components/paper-upload.tsx` (layout of the paper view only), `src/components/paper-upload.module.css` (card styles; removed rules for the old tabs and section controls)

## Checks

| Command | Result |
| --- | --- |
| `npm run typecheck` | Pass |
| `npm run lint` | Pass |
| `npm test` | Pass, 127/127 |
| `npm run build` | Pass (only the known pdfjs warning, F014) |

## Browser checks (2026-11-05, `next start`, Claude desktop browser pane, signed in)

The lesson was exercised with the temporary fixture harness (`/t0026-verification`, deleted afterwards); the toolbar and checkpoint on the real Transformer paper and the T0026 Abstract fixture paper.

| Check | Observed |
| --- | --- |
| Words → Read → Check, wrong answer | Pass: per-option marks and explanations, "Independent attempt; needs review", "Marked for review", "Try a smaller step with help" |
| Help | Pass: opens in view and takes focus; labeled background, example, limits, quote, easier check; close and return buttons |
| Question 2 after help, writing card, skip and finish | Pass: "Practiced with help"; writing card optional; recap badges correct |
| Back navigation via finished steps; "Review answers" | Pass |
| Toolbar: section select, mode toggle, Original paper toggle, ⋯ menu (Escape and outside click close it) | Pass |
| Checkpoint card on the real paper (saved question set) | Pass; locked checkpoint on a lesson-less paper shows a "Go to the lesson" link |
| Section with nothing to practice | Pass |
| Light and dark | Pass |
| 375 px phone width | Pass: no horizontal scroll; full-width main button; stacked toolbar |

Bug found and fixed during verification: the practice view kept a stale card position when saved progress changed underneath it (for example after a reset), leaving the Check step empty. It now falls back to the first unanswered question. Opening help from saved progress no longer scrolls the page on load.

## Highlight colour (follow-up the same day)

The owner asked for a darker accent so it's clearer what to act on. They chose deep moss: `--ws-highlight` `#3f5a2a` in light mode and `#a9c47f` in dark mode, with hover, contrast and soft-tint companions in `src/app/globals.css`. Contrast is about 6.9:1 as text on the light background, 7.7:1 for light text on the light-mode fill, and about 9.5:1 in dark mode.

It's used only in the learning panel, for what you act on and where you are: the main buttons, the current step bar and label, the selected answer, the active question pill and mode toggle, help and evidence links, the help panel heading and top edge, the vocabulary term edge, the recap idea and next step, the checkpoint question label and feedback heading, the start-card top edge, and focus rings. "Supported" answers keep the existing success green. Buttons outside the learning panel are unchanged.

Checked in dark and light mode on the fixture harness (lesson, help, recap) and the real paper (toolbar, checkpoint). Checks pass: typecheck, lint, tests (127/127) and build.

A second edge case was fixed: after saved progress was reset while the lesson was open, answering question 1 jumped straight to question 2. The fallback card is now kept once it's chosen.

Not run: grading a written sentence (spends AI allowance), uploaded-PDF paper with the PDF viewer inside the toggle, and screen-reader testing.

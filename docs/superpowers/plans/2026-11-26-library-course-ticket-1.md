# Library Course — Ticket 1 (Course Page and Grid on Existing Data) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn each paper into a Khan-style course page (layout A) with units, lessons, unit checks, deterministic mastery and a Paper test, and turn the Library list into course cards. No new AI calls.

**Architecture:**
- One pure module, `src/lib/course.ts`, turns `{ sections, progress }` into a `Course`. The course page, the Library card summary and the server's saved summary all go through it.
- `/dashboard/papers/[paperId]` becomes the course page.
- The existing lesson page moves unchanged to `/dashboard/papers/[paperId]/units/[sectionId]`.
- Old `?section=` links still work.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Zod 4, `node --test` with `.mts` tests, Supabase JSONB progress. No new dependencies, no migration.

**Spec:** `docs/superpowers/specs/2026-11-26-library-course-design.md`. This plan implements §7 ticket 1 only.

## Global Constraints

- **Prerequisite:** do not start until T0083 and T0085 are `COMPLETE` in `docs/Tickets.md`. This is the owner's decision of 2026-11-26.
- **One ticket:** this is ticket 1 only. No background topics, no `/api/course-map`, no `/api/course-topic`, no Research link. Those belong to tickets 2 and 3.
- **No AI calls,** no migrations, no new dependencies, no new tables.
- **Mastery levels:** `"not-started" | "familiar" | "proficient" | "mastered"`.
  - Proficient means the lesson is finished, the unit check is done, and its answers average at least **0.70** of `maxScore`.
  - Mastered means proficient, plus every counted answer is at least **4/5** (score/maxScore ≥ 0.8).
- **Unit check:** done when **4** graded answers (`CHECKPOINT_QUESTIONS_PER_SECTION`) from the current question set exist. The average divides by `max(4, counted answers)`, so unanswered questions count as 0.
- **Challenged grades:** the effective score is `challengedGrade?.score ?? grade.score`. The original `grade` is never overwritten.
- **Guided but open:** every unit link always works. "Up next" recommends a step and never locks one.
- **Mastery bars:** three segments; familiar fills 1, proficient fills 2, mastered fills 3. Use existing `--ws-*` tokens and work in light and dark mode.
- **Old links keep working:** `lessonQuestionHref` and old `/dashboard/papers/<id>?section=…&question=…` links open the same lesson and question as before.
- **AGENTS.md:** strict types, no `any`, Zod-validated stored data, the completion report fields, and `docs/verification/<ticket>.md`.

## Review Focus

1. **A paper saved before this ticket** has no `questionSetId` stamps, no `courseSummary`, and possibly no `outline`. The course page must render with legacy answers counted, and the Library card shows "Open to see your progress". → Task 1 test `legacy unstamped answers count when no stamped answers exist`; Task 3 test `list row without courseSummary has no course`.
2. **Merged or skipped sections.** Units follow `navigableSections(buildSectionOutline(...))`. A merged run is one unit keyed by its `merged-a-b` id, and skipped rows are absent. → Task 1 test `merged and skipped outline rows shape the units`.
3. **A regenerated question set.** Answers from the old set must not count toward the new set's check. → Task 1 test `answers from an earlier question set are ignored`.
4. **An unreviewed outline** (`outline.reviewed === false`). Opening a unit must still show the outline panel first, as today. The course page shows a "Review the sections first" notice that links to the first unit. → Task 5 manual check.
5. **An old deep link** `/dashboard/papers/<id>?section=<s>&question=<q>` must land on the unit route with that question focused, and must not land on the course page. → Task 4 test `lessonQuestionHref builds the unit route` plus a Task 4 manual check.

---

### Task 0: Ticket card

**Files:**
- Modify: `docs/Tickets.md`. Add the card after T0085.
- Create: `docs/verification/T0086.md`, with an empty template following `docs/Manual_Verification_Guide.md`.

T0086 is the next unused number. T0084 is unused but may be reserved, so confirm with `rg -n "T008[4-9]" docs` before writing.

- [ ] **Step 1: Write the T0086 card.**
  - Status `PLANNED`, until T0083 and T0085 are `COMPLETE`.
  - Branch `codex/t0086-library-course`.
  - Depends on: T0083, T0085.
  - Spec: the design doc above.
  - Allowed areas: the files listed in Tasks 1–6.
  - Do not touch: migrations, AI prompts and schemas, grading logic, `learning-flow.ts` stage logic, the research workspace.
  - Requirements and acceptance: §7 ticket 1 of the spec and the Global Constraints above.
- [ ] **Step 2: Commit.** `git commit -m "docs(t0086): ticket the Library course page"`

### Task 1: The course module

**Files:**
- Create: `src/lib/course.ts`
- Test: `tests/course.test.mts`

**Interfaces:**
- Consumes:
  - `buildSectionOutline` and `navigableSections` from `src/lib/section-outline.ts`;
  - `WorkspaceProgress`, `SectionProgress` and `WorkspaceAnswer` from `src/lib/paper-workspaces.ts`, using the two optional answer fields added in Task 2;
  - `CHECKPOINT_QUESTIONS_PER_SECTION` from `src/lib/ai-usage-estimate.ts`;
  - `LEARNING_STAGES` from `src/lib/learning-flow.ts`.
- Produces:

```ts
export const MASTERY_LEVELS = ["not-started", "familiar", "proficient", "mastered"] as const;
export type Mastery = (typeof MASTERY_LEVELS)[number];
export const PAPER_TEST_STATES = ["not-started", "in-progress", "graded", "recheck-passed"] as const;
export type PaperTestState = (typeof PAPER_TEST_STATES)[number];
export type LessonState = "not-started" | "in-progress" | "finished";
export type UnitCheck = { graded: number; total: number; averageShare: number | null; done: boolean; allAtLeastFour: boolean };
export type CourseUnit = { number: number; sectionId: string; title: string; memberIds: string[]; lesson: LessonState; check: UnitCheck; mastery: Mastery };
export type CourseStep = { kind: "lesson" | "check"; sectionId: string } | { kind: "paper-test" };
export const CourseSummarySchema = z.object({ units: z.array(z.enum(MASTERY_LEVELS)).max(1_000), paperTest: z.enum(PAPER_TEST_STATES) }).strict();
export type CourseSummary = z.infer<typeof CourseSummarySchema>;
export type Course = { units: CourseUnit[]; paperTest: PaperTestState; upNext: CourseStep | null; summary: CourseSummary };
export function buildCourse(input: { sections: readonly OutlineSourceSection[]; progress: WorkspaceProgress }): Course;
```

**Rules for `buildCourse`**, copied from spec §6.3:
- **Units:** one per navigable outline row, numbered from 1 in reading order. Progress is read from `progress.sections[unit.sectionId]`.
- **`lesson`:** let `s` be the section's progress.
  - `finished` if `s.beginner?.[s.guideId]?.step === "recap"`. Otherwise `finished` if there is no beginner entry for `s.guideId` and `s.stage` comes after `"READING"` in `LEARNING_STAGES`.
  - `in-progress` if `s.guideId !== null`.
  - `not-started` otherwise.
- **Counted answers:** answers with a non-null `grade` and `questionSetId === s.questionSetId`. If none of the section's answers has a `questionSetId`, every graded answer counts instead.
- **`check`:**
  - `total` = `CHECKPOINT_QUESTIONS_PER_SECTION`.
  - `graded` = the number of counted answers.
  - `averageShare` = the sum of effective score/maxScore divided by `max(total, graded)`, or null when `graded === 0`.
  - `done` = `graded >= total`.
  - `allAtLeastFour` = `graded > 0` and every counted answer's share is at least 0.8.
- **`mastery`:**
  - `mastered` = proficient and `allAtLeastFour`.
  - `proficient` = `lesson === "finished"` and `check.done` and `averageShare >= 0.7`.
  - `familiar` = the lesson isn't `not-started`, or any answer in the section is graded.
  - `not-started` otherwise.
- **`paperTest`:**
  - `not-started` if `progress.synthesis?.startedAt` is not set.
  - `in-progress` if `completedAt` is null.
  - `recheck-passed` if `recheck.grade` and `recheck.previous` exist and `recheck.grade.score / recheck.grade.maxScore >= previous.grade.score / previous.grade.maxScore`.
  - `graded` otherwise.
- **`upNext`:**
  - The first unit whose lesson is not finished → `{ kind: "lesson" }`.
  - Otherwise, the first unit whose check is not done → `{ kind: "check" }`.
  - Otherwise, `{ kind: "paper-test" }` unless `paperTest` is `graded` or `recheck-passed`.
  - Otherwise null.
- **`summary`:** `{ units: units.map(u => u.mastery), paperTest }`.

- [ ] **Step 1: Write the failing tests in `tests/course.test.mts`.** Follow the fixture style of `tests/paper-summary.test.mts`: sections s1–s4, with s4 "References" skipped by default. Tests:
  - `a fresh paper is all not-started and up next is the first lesson`: `units.length === 3`, with every mastery `not-started` and `upNext` equal to `{ kind: "lesson", sectionId: "s1" }`.
  - `merged and skipped outline rows shape the units`: with `mergedWithPrevious: ["s3"]`, the units are `["s1", "merged-2-3"]` with numbers `[1, 2]`.
  - `beginner recap finishes the lesson; stage CHECKPOINT finishes a non-beginner lesson`: covers both paths, plus `in-progress` when `guideId` is set but the step is `"practice"`.
  - `one 5/5 answer is not proficient`: `graded === 1`, `averageShare === 0.25`, `done === false`, mastery `familiar`.
  - `four answers averaging 0.7 with a finished lesson are proficient`: scores 4, 4, 3, 3 out of 5 give 0.7, so `proficient`.
  - `four answers at 4/5 or better are mastered`: scores 5, 4, 4, 4 → `mastered`; scores 5, 5, 5, 3 → `proficient`.
  - `a challenged grade replaces the original score`: grade 2 with `challengedGrade` 5 counts as 5.
  - `answers from an earlier question set are ignored`: two stamped answers from set A, four from set B, and `questionSetId` = B, so `graded === 4`.
  - `legacy unstamped answers count when no stamped answers exist`.
  - `paper test states`: not-started; in-progress; graded; recheck-passed when the re-check is equal or higher; graded when the re-check is lower.
  - `up next moves to checks, then the paper test, then null`.
  - `summary mirrors unit mastery`.
- [ ] **Step 2: Run the tests to see them fail.** Run `node --test tests/course.test.mts`. Expected: FAIL (cannot find module `../src/lib/course.ts`).
- [ ] **Step 3: Implement `src/lib/course.ts`** with the interfaces and rules above. Keep helper functions private, apart from the exports listed. Task 2's optional answer fields must exist first, so do Task 2 Step 3 before this step, or in the same commit.
- [ ] **Step 4: Run the tests to see them pass.** Run `node --test tests/course.test.mts`. Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "feat(t0086): derive a course from saved progress"`

### Task 2: Stamp answers with their question set and a challenged grade

**Files:**
- Modify: `src/lib/paper-workspaces.ts`, for `WorkspaceAnswerSchema` and `WorkspaceProgressSchema`.
- Modify: `src/components/paper-upload.tsx`:
  - the grading success path around line 375;
  - `challengeCheckpointGrade` around line 405.
- Test: `tests/course.test.mts`, or `tests/workspace-recovery.test.mts` if schema tests live there; check with `rg -n "WorkspaceProgressSchema" tests`.

**Interfaces:**
- Produces:
  - two new `WorkspaceAnswerSchema` fields, `questionSetId: z.string().uuid().nullable().optional()` and `challengedGrade: AnswerGradeSchema.nullable().optional()`;
  - a new `WorkspaceProgressSchema` field, `courseSummary: CourseSummarySchema.optional()`, which is server-owned and written in Task 3.

`CourseSummarySchema` lives in `course.ts`. `course.ts` imports only types from `paper-workspaces.ts`, so there's no runtime import cycle; check that typecheck passes.

- [ ] **Step 1: Write the failing test** `older progress without the new fields still parses`. `WorkspaceProgressSchema.parse` on progress whose answers have neither new field, and with no `courseSummary`, succeeds. Add a second case in which a `challengedGrade` with `score: 6` is rejected.
- [ ] **Step 2: Run it.** Run `node --test tests/<file>`. Expected: the second case fails, because the field is unknown under `.strict()`.
- [ ] **Step 3: Add the three optional fields.**
- [ ] **Step 4: Update the client.**
  - In the grading success `updateAnswer(...)`, also set `questionSetId` to the current section's `questionSetId`.
  - In `challengeCheckpointGrade`, on success, set `challengedGrade: parsed.data.challenge.regrade` on that `questionId`'s answer, but only when `challenge.status === "complete"`.
  - When an answer is re-graded after an edit (around line 366), clear `challengedGrade` to `null`.
- [ ] **Step 5: Run the checks.** Run `npm test && npm run typecheck`. Expected: pass.
- [ ] **Step 6: Commit.** `git commit -m "feat(t0086): stamp graded answers with their question set and challenge"`

### Task 3: Server-owned course summary on save and in the paper list

**Files:**
- Modify: `src/lib/paper-workspaces-store.ts`:
  - `saveWorkspaceProgress`;
  - `withServerOwnedProgress`;
  - `LIST_COLUMNS` and `listRow`, plus the row-to-summary mapping around line 39.
- Modify: `src/lib/paper-workspaces.ts`, where `PaperSummarySchema` gains `course: CourseSummarySchema.optional()`.
- Test: `tests/course.test.mts`

**Interfaces:**
- Consumes: `buildCourse` and `CourseSummarySchema` (Task 1).
- Produces: `export function withCourseSummary(sections: readonly OutlineSourceSection[], progress: WorkspaceProgress): WorkspaceProgress` in `course.ts`. It returns the progress with `courseSummary` set to `buildCourse(...).summary`, and ignores any incoming `courseSummary`.

- [ ] **Step 1: Write the failing tests.**
  - `withCourseSummary overwrites a client-sent summary`: incoming `courseSummary` `{ units: ["mastered"], paperTest: "graded" }` on a fresh paper becomes three `not-started` units.
  - `list row without courseSummary has no course`: test the exported row mapper if it is pure, or extract `summaryFromListRow(row, now)` as an exported pure function for this test.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Wire up the server.**
  - Apply `withCourseSummary(paper.sections, merged)` inside `saveWorkspaceProgress`, after `withServerOwnedProgress`, so the stored summary always matches the stored progress.
  - Add `course_summary:progress->courseSummary` to `LIST_COLUMNS`.
  - Parse it with `CourseSummarySchema.safeParse` and attach it as `course` only when the parse succeeds.
- [ ] **Step 4: Run the checks.** Run `npm test && npm run typecheck`. Expected: pass.
- [ ] **Step 5: Commit.** `git commit -m "feat(t0086): save a course summary with progress and list it"`

### Task 4: Routes: course page, unit page and old links

**Files:**
- Create: `src/lib/workspace-routes.ts`. Move `WorkspaceView`, `workspaceView`, `paperHref` and `paperSummaryHref` here from `src/components/paper-library-sidebar.tsx`, and re-export them from there so existing imports keep working.
- Create: `src/app/dashboard/papers/[paperId]/units/[sectionId]/page.tsx`, returning `null` with metadata `{ title: "Unit | HUGRPT" }`, like the sibling pages.
- Modify:
  - `src/lib/paper-threads.ts`, for `lessonQuestionHref` and `lessonLinkTarget`;
  - `src/components/use-lesson-link.ts`;
  - `src/components/paper-upload.tsx`, for `routePaperId` and the view switch.
- Test: create `tests/workspace-routes.test.mts`, and update `tests/paper-threads.test.mts`.

**Interfaces:**
- Produces:
  - `WorkspaceView` gains `{ name: "unit"; paperId: string; sectionId: string; part: "lesson" | "check" }`.
  - `export function unitHref(paperId: string, sectionId: string, options?: { part?: "check"; question?: string }): string`, which builds `/dashboard/papers/<id>/units/<section>` plus an optional `?part=check` and `question=<q>`.
  - `workspaceView(pathname: string, search?: URLSearchParams): WorkspaceView`. `part` comes from `search?.get("part") === "check"`.
  - `lessonQuestionHref(paperId, sectionId, questionId)` now returns `unitHref(paperId, sectionId, { question: questionId })`.
  - `lessonLinkTarget(sectionId: string | null, params: URLSearchParams, sections, progress)`, so the section can come from the path or from the old `?section=`.

- [ ] **Step 1: Write the failing tests.**
  - `workspaceView parses the unit route`: `/dashboard/papers/abc/units/merged-2-3` gives `{ name: "unit", paperId: "abc", sectionId: "merged-2-3", part: "lesson" }`, and the `?part=check` variant gives `part: "check"`.
  - `paper route is still the paper view`.
  - `lessonQuestionHref builds the unit route`.
  - The existing `lessonLinkTarget` cases, updated to the new signature.
- [ ] **Step 2: Run them.** Run `node --test tests/workspace-routes.test.mts tests/paper-threads.test.mts`. Expected: FAIL.
- [ ] **Step 3: Implement the route helpers.**
- [ ] **Step 4: Wire the workspace.**
  - `routePaperId` covers both `paper` and `unit` views.
  - For a `unit` view, select `view.sectionId` once the paper is idle, the same way `use-lesson-link` does today. Set `activeView: "questions"` when `part === "check"`. Then render `renderPaper(view.paperId)`, which is the existing lesson page, unchanged.
  - The breadcrumb on that page becomes Library / *paper title*, linking to `paperHref`.
  - `use-lesson-link`: on an old `?section=` link, select as today, then call `router.replace(unitHref(paper.id, target.sectionId, …))` instead of `paperHref`.
  - Section switches inside the lesson toolbar `router.replace` to the new section's `unitHref`, so the URL tracks the unit.
- [ ] **Step 5: Run the checks.** Run `npm test && npm run typecheck && npm run lint`. Expected: pass.
- [ ] **Step 6: Commit.** `git commit -m "feat(t0086): unit route for lessons, keeping old section links"`

### Task 5: The course page (layout A)

**Files:**
- Create: `src/components/course-page.tsx` and `src/components/course-page.module.css`.
- Modify: `src/components/paper-upload.tsx`. The `paper` view renders `<CoursePage>` instead of `renderPaper`.
- Reference: the mockup `.superpowers/brainstorm/10134-1795752011/content/course-layout.html`, option A, in the main checkout. Spec §6.1.

**Interfaces:**
- Consumes: `Course` and `buildCourse` (Task 1); `unitHref` and `paperSummaryHref` (Task 4).
- Produces: `export default function CoursePage(props: { paperId: string; title: string; detail: string | null; orientation: SavedPaperOrientation | undefined; outlineReviewed: boolean; course: Course; onOpenPaperTest: () => void }): JSX.Element`.

What the page shows, per spec §6.1 for ticket 1:
- **Header:**
  - the title, with `orientation.content.field` and `difficulty` when present;
  - "N units";
  - "X of N units proficient or better";
  - an "Up next" link to `unitHref` for the step, or "Paper test" calling `onOpenPaperTest`.
  - When `outlineReviewed === false`, a notice reads "Review the sections first" and links to the first unit.
- **Sidebar:** each unit as "UNIT n" plus its title and a three-segment mastery bar, then "Paper test". Clicking a row scrolls to the unit's card, and the current `upNext` unit is highlighted. Below 768px, the sidebar becomes a `<select>` unit picker.
- **Unit card:**
  - the heading "Unit n: title" and a mastery pill ("Not started" / "Familiar" / "Proficient" / "Mastered");
  - a left column, "Background you'll need", that shows only "Background topics arrive in a later update." This is the placeholder for ticket 2;
  - a right column, "From the paper", with "▶ Lesson" (`unitHref`) and "✎ Unit check · *graded*/4 graded" (`unitHref(…, { part: "check" })`). Done items get the filled icon.
- **Paper test card:** "Explain the problem, approach, result and a limitation in your own words · re-checked a few days later", with Start, Continue or a state label.
  - `onOpenPaperTest` sets the existing `synthesisPaperId` and navigates to the first unit's `unitHref`, where the synthesis panel already renders.
- **Summary link:** links to `paperSummaryHref`.
- **Data flow:** `paper-upload.tsx` computes `buildCourse({ sections: paper.sections, progress })` with `useMemo` and passes it in. The component computes nothing itself.

- [ ] **Step 1: Build `CoursePage` and its CSS.** Use only `--ws-*` tokens. Background-topic icons stay out until ticket 2.
- [ ] **Step 2: Wire it into the `paper` view.**
- [ ] **Step 3: Run the checks.** Run `npm run typecheck && npm run lint && npm test && npm run build`. Expected: all pass.
- [ ] **Step 4: Run the manual checks** with `preview_start` on the dev server, then record them in `docs/verification/T0086.md`:
  - a fresh paper shows "Review the sections first";
  - finishing a lesson moves "Up next" to that unit's check;
  - four graded answers at 4/5 or better show "Mastered";
  - a merged section shows as one unit;
  - Paper test Start opens the synthesis;
  - an old `?section=&question=` link opens the unit and question;
  - light and dark mode;
  - a 375px width.
- [ ] **Step 5: Commit.** `git commit -m "feat(t0086): course page for each paper"`

### Task 6: Library course cards

**Files:**
- Modify: `src/components/paper-library.tsx`, and the styles in `src/components/paper-upload.module.css`, or a new `paper-library.module.css` if the rules exceed about 30 lines.

**Interfaces:**
- Consumes: `PaperSummary.course?: CourseSummary` (Task 3).

What changes:
- Each row becomes a card with:
  - the title and detail line;
  - one three-segment bar per unit, plus a ★ cell for the Paper test;
  - "X of N units proficient or better".
- The existing search, load-more, empty and error states stay.
- When `course` is absent, the card shows "Open to see your progress".
- The grid is `repeat(auto-fill, minmax(280px, 1fr))`, which gives one column at 375px.

- [ ] **Step 1: Implement the cards.**
- [ ] **Step 2: Run the checks.** Run `npm run typecheck && npm run lint && npm test && npm run build`. Expected: all pass.
- [ ] **Step 3: Run the manual checks** and record them in `docs/verification/T0086.md`:
  - a paper saved after this ticket shows bars;
  - an untouched old paper shows "Open to see your progress";
  - search still filters;
  - mobile width;
  - dark mode.
- [ ] **Step 4: Set the ticket status and commit.** Set T0086's status to `VERIFY` in `docs/Tickets.md` and fill in the completion report. Then `git commit -m "feat(t0086): course cards in the Library"`.

# Library as a Course — Design

Status: approved by the owner on 2026-11-26. Not a ticket; it does not authorize implementation. It is split into tickets in `docs/Tickets.md` (ticket 1 is T0086).

## 1. Intent

The owner wants the Library to feel like a Khan Academy course: a paper broken into units with their dependencies laid out, so progress is linear and visible, and so a learner with no background in the field can work through the paper from the start.

The two dashboard areas get distinct jobs:

- **Research** (Milestone 16, `/dashboard/research`) is where open-ended reading and question asking happen: digging deeper, arXiv retrieval, citations.
- **Library** is where questions are generated, knowledge is tested, and learners get feedback on their understanding. It also keeps the short lesson with its passage beside it, so it works on every paper today.

The target learner is unchanged: a self-directed high-school or early-undergraduate student with no mentor (see the no-mentor direction). The AI grader, mastery levels, the synthesis and the delayed re-check are the only judges of understanding.

## 2. Goals, non-goals, anti-goals

**Goals**
- A per-paper course page in "layout A" (below): a unit sidebar with mastery bars, unit cards split into "Background you'll need" and "From the paper", an "Up next" pointer, and a final Paper test.
- **Units are the paper's sections, as the learner's existing outline defines them (T0029).** Skipping, including or merging sections in the outline changes the units.
- Background ("dependency") topics for each unit: one level of "just enough" background for a fairly smart newcomer, explained in terms of how the paper uses it.
- Known topics can be skipped by passing a quick check, not by self-declaring.
- Guided but open: every unit and topic is always clickable. "Up next" recommends; nothing locks.
- The Library list becomes a grid of course cards, each with a mastery bar.
- When a learner is still stuck, a link sends them to Research to go deeper.

**Non-goals (this design)**
- Remembering known topics across papers: passing "softmax" in one paper won't mark it known in another. This needs an account-level topic store and is a follow-up.
- Several lessons per unit (3.1, 3.2…). That needs sub-section structure, which only arXiv imports get, through T0058. PDFs stay at one lesson per unit.
- Recursive background: there is no second level of topics under a topic. Going deeper is Research's job.
- Locked progression, prerequisites that gate, or streak-based unlocking.
- Mentor or teacher features.
- New database tables, migrations or dependencies.

**Anti-goals: failure even if it technically works**
- Background presented as if the paper said it. Background must be labeled as general knowledge, and each topic must quote the paper sentence that needs it.
- A course page that spends most of a day's AI allowance before the learner answers anything.
- A generic textbook chapter ("Linear algebra, part 1") instead of the specific idea this paper leans on.
- A harsh or wrong grade that blocks progress. Nothing gates, and grade challenges (T0033) still apply.

## 3. Constraints (verified against `main` at `d9b4f29`)

- **Base branch:** build on current `main`. It already contains Milestone 16, the UI redesign (PR #2), T0083 (sidebar paper threads) and T0085 (research agent harness). T0083 and T0085 were `VERIFY` when this was written and are now `COMPLETE` (accepted 2026-11-26).
- **AI allowance:**
  - The account allowance is 60 calls a day in production (raised from 40 on 2026-11-16), with 5 per minute.
  - Every new AI capability counts against it and must appear in the T0030 call estimate.
- **Storage:**
  - Progress lives in `paper_workspaces.progress` (JSONB), validated by `WorkspaceProgressSchema` in `src/lib/paper-workspaces.ts`.
  - The orientation (T0034) and synthesis (T0032) already store generated content there. That precedent lets this design avoid a migration.
- **Paper list:**
  - The list returns `PaperSummary` only (no progress). The T0036 `recheck` summary is the precedent for adding a small server-computed summary to each list row.
- **Workspace component:**
  - The dashboard workspace is one persistent component (`src/components/paper-upload.tsx`, about 1,300 lines) mounted in `app/dashboard/layout.tsx`. Views are chosen from the URL.
  - New course rendering should live in its own components, not grow that file.
- **AGENTS.md rules:**
  - AI capabilities stay small and separate.
  - Output is validated with Zod before use.
  - Quotes are checked verbatim against section text.
  - The application, not the model, controls progression.
- **Research availability:**
  - Research is merged to `main` but sits behind `RESEARCH_WORKSPACE_ENABLED`, which is unset in production, so `/dashboard/research` is a 404 there today.
  - Research handles arXiv papers only, not plain PDF uploads.
- **Existing deep links (T0083):** sidebar thread rows link to `/dashboard/papers/[paperId]?section=…&question=…` through `lessonQuestionHref` in `src/lib/paper-threads.ts`. Those links must keep opening the lesson or question they point at.
- **Roadmap guard:** `docs/Tickets.md` "Future work" lists "user mastery graphs" and "adaptive curricula" as not MVP without new tickets. These tickets introduce per-paper mastery levels explicitly. Nothing here adapts the curriculum: the order is fixed by the outline.

## 4. Approaches considered

1. **A course view built on existing stored data. Chosen.**
   - One new AI call per paper produces the course map, which is saved in progress JSON.
   - A topic lesson is generated only when a learner needs it.
   - One pure function turns saved progress into the course.
   - No migration.
2. **Normalized tables** for courses, units, topics and topic progress.
   - Makes cross-paper "already known" natural.
   - Costs a migration, new routes and more risk, all for a feature deferred above.
   - Rejected for now; it remains the path if cross-paper knowledge is ticketed.
3. **No course map: topics are generated when a unit opens.**
   - Cheapest in AI calls.
   - But the page can't show the whole map up front, which is the point of the Khan layout.
   - Rejected.

The owner picked 1 on 2026-11-26.

## 5. Decisions

### Decided by the owner
- Khan-style layout A, not the single-column learning path.
- Units = sections; the order is guided but open.
- Background goes one level deep, aimed at a fairly smart newcomer, explained in the paper's context. Research handles anything deeper.
- Known topics can be skipped.
- The lesson and passage stay in the Library.
- Approach 1.
- Course work waits until T0083 (sidebar paper threads) and T0085 (research harness) are accepted, so ticket 1 builds on settled code (2026-11-26).

### Proposed by Claude: the owner may override
- **One mastery definition on both server and client.** Mastery is deterministic, computed in code from saved grades, with no AI call. The thresholds are in §6.3.
- **Pre-checks come with the map.** The course map call also generates each topic's quick pre-check. Skipping a known topic then costs no further AI call; only a failed pre-check triggers the topic lesson call.
- **A topic appears once**, in the first unit that needs it. Later units show "covered in Unit N" and link to it. The model is told this, and code also removes duplicates by normalized title.
- **Orientation stays as it is.** On the course page, its field, paper question and difficulty appear in the header. Its prerequisite list is hidden once a course map exists, so the page never shows two competing lists.
- **The Paper test is the existing four-part synthesis plus the delayed re-check (T0032/T0036),** reached from the course page.
- **The "still stuck" link depends on Research:**
  - It shows "Dig into this in Research" only when Research is enabled and the paper is an arXiv import Research can open.
  - Otherwise it falls back to the existing "Ask your own question" (T0027) on the lesson's passage.

## 6. Design

### 6.1 What the learner sees

```
Library (grid)
┌──────────────────────────┐ ┌──────────────────────────┐
│ Attention Is All You Need│ │ <paper 2>                │
│ ▰▰▰ ▰▱▱ ▰▰▱ ▱▱▱ ▱▱▱  ★   │ │ ...                      │
│ 2 of 5 units proficient  │ │                          │
└──────────────────────────┘ └──────────────────────────┘

Course page (/dashboard/papers/[paperId])
┌ Field · difficulty · N units      Title     [Up next: <step> → ] ┐
│ UNIT 1 ▰▰▰   │ Unit 2: Model architecture             Familiar  │
│ UNIT 2 ▰▱▱ ◀ │ Background you'll need   │ From the paper §3     │
│ UNIT 3 ▰▰▱   │  ✓ Dot products (known)   │  ▶ Lesson             │
│ ...          │  ◇ Softmax                │  ✎ Unit check (4 Qs)  │
│ PAPER TEST   │ Still stuck? Dig into §3 in Research →            │
└──────────────┴────────────────────────────────────────────────────┘
```

Reference mockup: `.superpowers/brainstorm/10134-1795752011/content/course-layout.html`, option A. It is local and not committed.

- **Course page:** the sidebar lists the units plus the Paper test, each with a three-segment mastery bar. The main column shows unit cards in order, with the selected unit first, then the Paper test card.
- **Opening a background topic:**
  - The topic shows its pre-check first.
  - A correct answer marks it **known**: the topic collapses, struck through, with a "known · passed check" tag.
  - A wrong answer opens the topic lesson. The lesson has a short explanation, how the paper uses the idea (with the verbatim quote), then one after-lesson check with feedback for every option.
  - Finishing the lesson marks the topic **learned**, whether or not the after-check was right. The result is recorded and counts toward mastery.
- **"▶ Lesson":** opens today's learning page for that section: lesson, passage side-by-side, highlight-to-ask, figure questions. Nothing changes inside it.
- **"✎ Unit check":** opens today's checkpoint for that section (four graded free-response questions, feedback, grade challenges).
- **"Up next":** the first step, in course order, that isn't done. The order within a unit is background topics, then the lesson, then the unit check. After the last unit comes the Paper test.
- **No course map yet:**
  - The "Background you'll need" column shows a single "Build the background map (1 AI call)" button.
  - The map is not generated automatically when a paper opens. This keeps T0029's rule that nothing is generated without a request.
- **Empty and old papers:** papers without a course map still get a working course page (units, lessons, checks, mastery). Background is simply absent until requested.

### 6.2 The course module (the core seam)

A pure function, server- and client-safe, in `src/lib/course.ts`:

```ts
buildCourse(input: {
  sections: readonly OutlineSourceSection[];
  progress: WorkspaceProgress;
}): Course
```

`Course` contains:
- the ordered units, which come from `buildSectionOutline` / `navigableSections`, so the outline decides them;
- each unit's background topics with their status (`new | known | learned | failed-precheck`);
- the lesson status, unit-check status and mastery for each unit;
- the Paper test status (from synthesis and re-check);
- the `upNext` step;
- a one-line summary for the Library card.

This is the one place that knows how progress becomes "course." Both the course page and the Library list's server summary call it. Tests target it directly, using fixture progress JSON. The page components only render a `Course`. They don't recompute status.

### 6.3 Mastery (deterministic)

These thresholds and definitions are Claude's proposal.

**What the inputs mean**
- **Lesson finished:**
  - For beginner-format lessons, the current guide version (`SectionProgress.guideId`) has reached `step: "recap"` in `SectionProgress.beginner`.
  - For older or non-beginner guides, the section `stage` is past `READING`.
  - No new field is added and the lesson page is unchanged.
- **Unit check answers:**
  - Only answers to the section's current question set count, so regenerated sets don't mix in.
  - `WorkspaceAnswer` gains an optional `questionSetId`, written when an answer is graded. That keeps `buildCourse` dependent on progress alone.
  - Older answers have no stamp. They count only when the section has no stamped answers at all.
- **Unit check done:** all four questions in the current set have a grade. Unanswered questions count as 0 toward the average, so one 5/5 answer can't make a unit Proficient.
- **Challenged grades:**
  - When a T0033 checkpoint challenge finishes, its upheld or raised score is copied into the answer's progress entry as an optional `challengedGrade`. The original `grade` is kept.
  - Mastery uses `challengedGrade` when present, so a corrected grade never holds a learner back.
  - Synthesis challenges already live in progress.
  - This is a small, additive change to T0033's completion path, in ticket 1's allowed areas.

**Levels, for each unit**
- **Not started:** no topic, lesson or check activity.
- **Familiar:** any activity (a topic handled, the lesson finished, or any checkpoint answer graded).
- **Proficient:**
  - Every background topic is known or learned.
  - The lesson is finished.
  - The unit check is done, with the four answers averaging at least 70% of `maxScore`.
- **Mastered:** proficient, and every checkpoint answer is graded at least 4/5, and no topic was learned only after failing both its pre-check and its after-check.

The **Paper test** has three states: not started, synthesis graded, and re-check passed. "Re-check passed" uses the existing T0036 comparison (the re-check is not lower than the original).

A per-unit delayed re-check, Khan's true "Mastered," is a follow-up.

### 6.4 AI capabilities (new, focused)

1. **`generateCourseMap()`** runs once per paper on request: `POST /api/course-map`, guarded by `requireApiUser` and counted in usage.
   - **Input:** the included units' titles plus a bounded excerpt of each. The builder sets the limits, sized like the T0034 orientation bounds.
   - **Output:** Zod-validated. For each unit, 0–4 topics. Each topic has:
     - `title`;
     - `neededFor`, a verbatim quote from that unit's section, checked with `quoteInTexts`;
     - `precheck`, one multiple-choice question in the `BeginnerChoice` shape, with feedback for every option.
   - **Validation:** topics whose quote fails verification are dropped, not trusted. Answer options are shuffled in code, as with F020.
   - **Saved as:** `progress.course.map`, with `generatedAt` and the section IDs it covered.
2. **`generateTopicLesson()`** runs once per topic, only after a failed pre-check: `POST /api/course-topic`.
   - **Input:** the topic title, its `neededFor` quote and the unit's section excerpt.
   - **Output:**
     - a short labeled-background explanation;
     - a "how the paper uses it" paragraph that cites the quote;
     - one after-lesson multiple-choice check.
   - **Saved as:** content under `progress.course.topics[topicId]`.

**Expected cost per paper:** 1 map call, plus 1 call per topic the learner doesn't already know. Lessons, checks and synthesis cost what they do today. Update `ai-usage-estimate.ts` and the outline estimate to include these.

### 6.5 Stored data (inside existing progress JSON)

`WorkspaceProgressSchema` gains an optional, strict `course`:

- `map`: the saved course map (§6.4), stored **per unit**: a record keyed by section ID, each entry with its own `generatedAt` and topics. Topic IDs are stable UUIDs assigned in code when a unit is saved, never regenerated.
- `topics`: a record keyed by topic ID, containing:
  - the pre-check result;
  - the generated lesson, if any;
  - the after-check result;
  - `completedAt`.

The field stays optional, so older progress still parses. `progressMatchesPaper` must reject a map whose section IDs or quotes no longer match the saved sections, as it does for orientation.

**If the outline changes after the map exists:**
- Units missing from the map show no topics, plus a "Refresh background map" action (one call, on request).
- A refresh generates **only the missing units**. Saved units and their known or learned results are untouched. The prompt receives the titles of topics already saved, and code removes any duplicate of a saved topic.
- Topics for sections no longer included are hidden, not deleted.

**Library list summary:** `PaperSummary` gains an optional `course` summary computed server-side with `buildCourse`. It holds the unit count, each unit's mastery and the Paper test state, following the T0036 `recheck` precedent.

### 6.6 Routing

- `/dashboard/papers` becomes the course-card grid (search stays).
- `/dashboard/papers/[paperId]` becomes the course page.
- The existing per-section learning page moves to a unit route. Claude's preference is `/dashboard/papers/[paperId]/units/[sectionId]`; the builder confirms it fits the persistent-workspace URL handling.
- The breadcrumb reads Library / Paper / Unit.
- **Backward compatibility:**
  - `/dashboard/papers/[paperId]?section=…` (with or without `&question=`) redirects to that unit's route, carrying `question`. T0083's sidebar links and any saved links keep working.
  - `lessonQuestionHref` is updated to produce the unit route directly.
- `/dashboard/papers/[paperId]/summary` is unchanged and linked from the course page.

### Implementation notes (T0086)

Ticket 1 changed these points from the text above while it was built and reviewed:

- **A finished lesson stays finished.** The beginner lesson's progress gains an optional `reachedRecap: true`, set when the lesson first reaches its recap. A lesson is finished at the recap or once that flag is set, so "Review answers", the step tracker or "Back to reading" no longer drop mastery back to Familiar. (§6.3 defined finished as `step: "recap"` and added no field.)
- **The unit route takes `?part=lesson|check|test`.** `lesson` opens the lesson view, `check` the unit check, and `test` the Paper test (the synthesis panel) over the learner's current unit. A URL without a part keeps the saved view. Applying a new unit URL closes a synthesis, orientation or reopened outline left open from earlier.
- **Unit cards stay in course order.** §6.1 put the selected unit first; the cards follow the outline, and the sidebar highlight and Up next mark the current step.
- **The list summary is computed at save time.** The server recomputes `courseSummary` from the paper and its progress on every save and stores it in the progress JSON; the paper list reads that column. Older answers are stamped with their question set, and completed challenges copied, when the paper is open (client hydration).

## 7. Suggested ticket split

The order is sequential; each ticket is independently useful. Ticket 1 depends on T0083 and T0085 reaching `COMPLETE`.

1. **Course page and grid on existing data.**
   - `buildCourse`, mastery, layout A, the unit route with the `?section=` redirect, the Library grid and the list summary.
   - The `questionSetId` stamp on graded answers and the `challengedGrade` copy on challenge completion.
   - No AI calls; no background column, except an empty state.
2. **Course map.**
   - `generateCourseMap`, `/api/course-map`, the background column, pre-checks and skipping as known.
   - Removal of duplicate topics, and the call estimate update.
3. **Topic lessons and the "still stuck" link.**
   - `generateTopicLesson`, `/api/course-topic`, the lesson and after-check, and the Research or Ask-your-own-question link.

Content flags (T0031) should cover topic pre-checks and lessons: in ticket 2 for pre-checks, in ticket 3 for lessons.

## 8. Left to the builder

- Exact input and output bounds and prompt wording for the two new AI calls.
- Exact responsive behavior of the sidebar at phone width (it should collapse to a unit picker).
- The visual treatment within the existing `--ws-*` tokens and light/dark themes.
- Whether the unit route needs a URL migration step for links saved under the old `/dashboard/papers/[paperId]` meaning.

## 9. Follow-ups (not in scope)

- Cross-paper known topics (approach 2 storage).
- A per-unit delayed re-check, for a true "Mastered."
- Several lessons per unit for arXiv imports, after T0058.
- Merging the orientation's prerequisites into the course map, to save a call.

# Continuous Library unit learning loop

Approved by the owner on 2026-11-26: each Library unit is one continuous flow, and background is generated when that unit starts. This supersedes the course-wide map and separate topic-lesson calls proposed for later tickets in `2026-11-26-library-course-design.md`.

## Learner path

1. **Background:** 0–3 focused prerequisite ideas. Each has a quick check. A correct answer marks it known and skips its explanation. A wrong answer reveals a one-level general-knowledge explanation, a concrete example, a paper connection, and an after-check. The paper sentence that needs the idea is quoted verbatim. Every explanation is labeled as general background, not a finding of the paper.
2. **Vocabulary:** plain definitions of terms that appear in this unit, with their source quotes.
3. **Paper:** the unit passage, with existing reader questions and figure tools.
4. **Apply:** the existing four free-response questions grounded in this unit, graded against the current rubric. Saved attempts, challenges, and revised answers remain available.
5. **Feedback:** an overview of the four grades, evidence, gaps, and a path to continue or revisit any stage. A learner can navigate freely at any time.

The course page selects one unit at a time from a compact chapter rail or mobile picker. The selected unit shows concise saved Background and Vocabulary explanations, a Paper focus with a source quote, and one Continue unit action; topic labels reflect saved quick-check progress. An unprepared unit explains that lesson details appear after starting it. Previous/Next controls and a mobile quick navigator move through the filtered unit set. Filters cover started state and mastery, with an empty state when no units match. The panel reads saved artifacts through ordinary GET requests; opening the course page does not make AI calls. Deep links to `?part=lesson|check` keep working for saved links. The Paper test remains a separate whole-paper exercise reachable from the chapter rail or mobile picker.

## Generation and progress

The existing guide call generates the background, vocabulary, and paper connection for the selected unit in one Zod-validated artifact. The existing question-set call generates Apply on request; grading still costs one call per answer. No paper-wide or per-topic AI call is added. The lesson call may use its existing one repair attempt. Saved version-1 lessons continue to render in their old UI. New progress fields are optional so old workspaces parse. `buildCourse` remains the only progress-to-mastery mapping.

No new package or database migration is required. Content is requested only when the learner enters a unit. The current estimate of 6–9 calls per unit plus synthesis stays accurate.

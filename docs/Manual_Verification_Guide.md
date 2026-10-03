# Manual Verification Guide

## Keep each ticket check small

Use the selected ticket's checklist in `Tickets.md`, the standard sample paper once T0003 adds it, and a few explicit failure cases. Record what was actually observed. Instructions alone are not evidence that a check passed.

For each implementation report, record:

| Field | Record |
| --- | --- |
| Ticket and branch | Ticket ID and tested branch/commit |
| Environment | Runtime, browser, and relevant local configuration; no secrets |
| Input | Standard fixture or exact alternative used |
| Steps and expected results | Short reproducible checklist |
| Observed results | Pass, fail, or not run for each check |
| Software checks | Commands and actual exit/results |
| AI quality | Separate findings for AI tickets |
| Pending review | Human checks, external services, or blockers still required |

The implementation handoff permits adding ticket-specific instructions and observations here. Do not turn an untested step into a passing result. Checks requiring a live provider or database remain unverified until run with configured access.

## Application commands

There are no application scripts yet. T0001 must document actual installation, dev server, lint, type checking, and build commands in `README.md`.

Once defined, run the documented equivalents of `npm run lint`, `npm run typecheck`, and `npm run build`. Run `npm test` or the documented test command only when a meaningful test suite exists. Report a missing suite as unavailable, not passing. Use the committed lockfile for subsequent installs. Do not add tooling or dependencies solely to manufacture a verification result.

## T0001 — Project Skeleton

After T0001 is implemented:

1. Follow the documented runtime and installation instructions from a clean checkout.
2. Start the documented development server; confirm it starts successfully.
3. Open its reported local URL.
4. Confirm the product name, short description, and future-upload placeholder are visible and readable.
5. Check a narrow viewport and a desktop viewport for obvious overflow or unreadable content.
6. Inspect the browser console for application errors.
7. Run the documented lint, type-check, and production build commands; record results.
8. Review the diff and dependencies for future-ticket functionality.

Current result: **Not run — T0001 has not been implemented.**

## Standard sample paper

T0003 selects one public/open text-based paper, saves `fixtures/papers/sample-paper.pdf`, and records title, authors, source URL, reuse terms, and a checksum alongside the fixture. Use that same input for subsequent manual checks. Do not imply a paper exists until it has been added.

Additional equation-heavy, two-column, image-only, or malformed fixtures are later work unless required by the active ticket. Identify the actual input used for each failure check.

## T0006 — Software correctness

After prerequisites and question generation exist:

1. Start the application and load the standard sample paper.
2. Select Introduction or the documented equivalent section.
3. Generate questions and confirm a nonempty set appears.
4. Confirm each visible question includes its type, difficulty, and text.
5. Compare questions with the selected section, confirming section references and answerability.
6. Generate several sets and check the UI remains usable.
7. Inject a controlled malformed response using the implementation's test or internal verification path. Confirm validation rejects it and the UI offers recovery. Repetition alone does not prove malformed-output handling.
8. Exercise a controlled provider failure and retry.
9. Check the console and run the documented software checks.

Current result: **Not run — T0006 and its prerequisites do not exist.**

## T0006 — Educational quality gate

Software success is separate from question usefulness. Evaluate **five representative paper sections × five generated sets = 25 samples**. Sections can come from the standard paper where suitable; document any extra source and reuse terms. Record section/source, generation configuration, generated set, and review findings so the judgment is reproducible.

Use these dimensions for each generated set, identifying offending questions where needed:

| Dimension | Assessment |
| --- | --- |
| Grounded in the paper | Yes/no; cite supporting section text |
| Tests understanding | 1–5, with reason |
| Answerable from the section | Yes/no |
| Useful difficulty | 1–5, with reason |
| Duplicate or redundant | Yes/no; identify duplicates |
| Good rubric | 1–5, with reason |

Before the run, the planning reviewer and ticket handoff should specify the acceptance standard for the ratings. Record the distribution and failure examples, not only an average. Do not label poor or ungrounded questions acceptable merely because JSON validates. The acceptance review must explicitly judge the quality evidence before T0007/T0008/T0010 proceed. If fixes are required, keep the subsystem in review or return it to implementation instead of advancing the dependent tickets.

## Other AI features

- **T0008:** Compare correct paraphrases, partial answers, and misconceptions with the same rubric and source. Check reasonable scoring, teaching feedback, and structured-output failure handling.
- **T0009:** Confirm guides prepare the user to read the selected section without replacing the original text or revealing checkpoint answers.
- **T0010:** Verify application-controlled stages end to end, including recovery and the final section.

These checks also require separate software and educational-quality findings. Checklists for other tickets are in `Tickets.md`.

## Acceptance review

Give the planning reviewer the completion report, diff or changed-file list, actual command results, observed manual results, quality evidence where applicable, and unresolved checks. The reviewer evaluates scope and dependencies as well as behavior.

- `ACCEPT`: Criteria and required verification are satisfied.
- `ACCEPT WITH FOLLOW-UP`: Criteria are satisfied; explicitly record nonblocking follow-ups.
- `FIX REQUIRED`: A requirement, scope boundary, or required verification remains unsatisfied. Describe the concrete correction or missing check.

After acceptance and authorized merge, mark the ticket `COMPLETE`, update the merged state snapshot, and prepare the next eligible handoff. A report or passing build alone is not an acceptance decision.

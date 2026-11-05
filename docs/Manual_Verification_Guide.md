# Manual Verification Guide

Each ticket's checklist, verification record, and acceptance notes live in `docs/verification/<ticket>.md` (for example `docs/verification/T0024.md`). Read only the active ticket's file; create it when a ticket has none yet. This file holds the shared rules below.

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

The implementation handoff permits adding ticket-specific instructions and observations to that ticket's verification file. Do not turn an untested step into a passing result. Checks requiring a live provider or database remain unverified until run with configured access.

## Application commands

The T0001 branch documents installation, development server, lint, type checking, and build commands in `README.md`. These commands become part of the accepted baseline only after review and merge.

Once defined, run the documented equivalents of `npm run lint`, `npm run typecheck`, and `npm run build`. Run `npm test` or the documented test command only when a meaningful test suite exists. Report a missing suite as unavailable, not passing. Use the committed lockfile for subsequent installs. Do not add tooling or dependencies solely to manufacture a verification result.

## Standard sample paper

T0003 selects one public/open text-based paper, saves `fixtures/papers/sample-paper.pdf`, and records title, authors, source URL, reuse terms, and a checksum alongside the fixture. Use that same input for subsequent manual checks. Do not imply a paper exists until it has been added.

Additional equation-heavy, two-column, image-only, or malformed fixtures are later work unless required by the active ticket. Identify the actual input used for each failure check.

## Other AI features

- **T0008:** See the dedicated structured answer grading checklist and verification record below.
- **T0009:** Confirm guides prepare the user to read the selected section without replacing the original text or revealing checkpoint answers.
- **T0010:** Verify application-controlled stages end to end, including recovery and the final section; see the checklist below.

## Acceptance review

Give the planning reviewer the completion report, diff or changed-file list, actual command results, observed manual results, quality evidence where applicable, and unresolved checks. The reviewer evaluates scope and dependencies as well as behavior.

- `ACCEPT`: Criteria and required verification are satisfied.
- `ACCEPT WITH FOLLOW-UP`: Criteria are satisfied; explicitly record nonblocking follow-ups.
- `FIX REQUIRED`: A requirement, scope boundary, or required verification remains unsatisfied. Describe the concrete correction or missing check.

After acceptance and authorized merge, mark the ticket `COMPLETE`, update the merged state snapshot, and prepare the next eligible handoff. A report or passing build alone is not an acceptance decision.

## Ticket verification files

| Ticket | File | Sections |
| --- | --- | --- |
| T0001 | [T0001.md](verification/T0001.md) | Project Skeleton; Frontend revision report |
| T0002 | [T0002.md](verification/T0002.md) | Research Paper Upload UI; Monochrome gradient-descent revision |
| T0003 | [T0003.md](verification/T0003.md) | PDF Text Extraction |
| T0004 | [T0004.md](verification/T0004.md) | Paper Section Model |
| T0005 | [T0005.md](verification/T0005.md) | Gemini API integration |
| T0006 | [T0006.md](verification/T0006.md) | Software correctness; Structured Question Generation; Educational quality gate |
| T0007 | [T0007.md](verification/T0007.md) | Question Answer Interface |
| T0008 | [T0008.md](verification/T0008.md) | Structured Answer Grading |
| T0009 | [T0009.md](verification/T0009.md) | Section Guide Generation |
| T0010 | [T0010.md](verification/T0010.md) | Guided Reading Flow |
| T0011 | [T0011.md](verification/T0011.md) | Supabase Foundation |
| T0012 | [T0012.md](verification/T0012.md) | Save Question Attempts |
| T0013 | [T0013.md](verification/T0013.md) | Paper Learning Results |
| T0014 | [T0014.md](verification/T0014.md) | MVP deployment |
| T0015 | [T0015.md](verification/T0015.md) | Separate Landing Page and Learning Dashboard |
| T0016 | [T0016.md](verification/T0016.md) | Original-PDF Learning Dashboard |
| T0017 | [T0017.md](verification/T0017.md) | Email and Password Login and Sign-Up |
| T0018 | [T0018.md](verification/T0018.md) | Require Supabase Login for the Learning Service |
| T0020 | [T0020.md](verification/T0020.md) | Account-Owned Saved Attempts |
| T0024 | [T0024.md](verification/T0024.md) | Save and Resume Paper Work |

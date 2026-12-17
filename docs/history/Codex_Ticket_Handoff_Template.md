# Codex Ticket Handoff Template

## How to use

The planning chat selects one `READY` ticket after its prerequisites are accepted and merged. Fill the template with that ticket's exact scope and criteria. Give the completed handoff to the implementation chat. Do not hand off the entire roadmap as an implementation request.

Use `codex/` branches. Require a completion report; return it to the planning reviewer. The implementer does not automatically merge or start the next ticket.

## Reusable handoff

```text
We are building an AI research-paper learning application.

Before coding, read:
- AGENTS.md
- docs/MVP_Technical_Design.md
- the selected ticket's section in docs/Tickets.md
- docs/Repo_Current_State.md
- docs/Manual_Verification_Guide.md (shared rules) and docs/verification/<ticket>.md
Read relevant entries in docs/Known_Issues_And_Followups.md.

Implement exactly one ticket:
[Ticket ID — Title]

Branch:
codex/[ticket-description]
Create it from the accepted main baseline after checking the working tree.
Preserve unrelated local changes.

Dependencies:
[Accepted and merged prerequisite tickets; state none if applicable]

Goal:
[Concrete result]

Allowed areas:
[Application files/systems and permitted documentation]

Do not touch / non-goals:
[Explicit boundaries]

Requirements:
[Exact requirements and required domain data]

Acceptance criteria:
[Observable outcomes]

Verification:
[Applicable commands, manual steps, standard fixture, controlled failures]
[For AI tickets: separate educational quality evaluation and acceptance standard]
Record actual results. State unavailable checks; do not claim they passed.

Documentation permissions:
Update only this ticket's status, its verification instructions/results,
and discovered follow-ups unless other documentation is explicitly allowed.
Identify merged-state updates for after acceptance and merge.

After implementation, provide:
1. Summary
2. Files Changed
3. Dependencies (with reasons)
4. Commands Run
5. Build/Test Results (lint, tests, type checking, build)
6. Manual Verification (steps, observed results, pending checks)
7. Scope Confirmation
8. Risks / Limitations
9. Follow-Ups
10. Documentation Updates

Leave the ticket in VERIFY for acceptance review when ready.
Do not merge or begin the next ticket automatically.
```

## First handoff — T0001

```text
We are building an AI research-paper learning application.

Before coding, read:
- AGENTS.md
- docs/MVP_Technical_Design.md
- the selected ticket's section in docs/Tickets.md
- docs/Repo_Current_State.md
- docs/Manual_Verification_Guide.md (shared rules) and docs/verification/<ticket>.md

Implement exactly one ticket:
T0001 — Project Skeleton

Branch:
codex/t0001-project-skeleton
Create it from the accepted main planning baseline after checking the working
tree. Preserve unrelated local changes. Dependencies: none.

Goal:
Create the initial Next.js + React + strict TypeScript application shell.

Allowed areas:
- Project and package configuration
- Initial application source files
- Basic global styling
- README.md setup and command instructions
- T0001 status and verification instructions/results
- Discovered follow-ups

Do not implement:
- OpenAI integration
- Actual file selection or PDF parsing
- Question generation or answer grading
- Supabase or authentication
- Paper recommendation, external search, or vector search

Requirements:
Create a minimal landing page containing:
- Product name
- Short explanation
- Placeholder area for a future research-paper upload
Choose compatible runtime/dependency versions. Configure lint, strict TypeScript
checking, and a production build. Document actual installation and run commands.
Keep the implementation simple and add only required dependencies.
Do not add tests that merely mirror static page markup.

Acceptance criteria:
- Dependencies install successfully
- Development server starts
- Landing page renders
- TypeScript check passes
- Lint passes
- Production build passes
- No future-ticket functionality exists
State whether meaningful automated tests exist and report unavailable checks.

Manual verification:
Follow the T0001 checklist in docs/verification/T0001.md.
Check the landing page at desktop and narrow viewport sizes, the browser console,
and the name/description/upload placeholder. Record actual observations and any
steps still awaiting human verification.

After implementation, provide:
1. Summary
2. Files Changed
3. Dependencies (with reasons)
4. Commands Run
5. Build/Test Results
6. Manual Verification
7. Scope Confirmation
8. Risks / Limitations
9. Follow-Ups
10. Documentation Updates

Move T0001 to VERIFY when ready. Do not mark it COMPLETE before acceptance and
merge. Identify Repo_Current_State.md updates for after merge. Do not merge or
begin T0002 automatically.
```

## Review prompt

```text
Here is the [ticket ID] Codex completion report, with its diff and verification
evidence. Review it against docs/Tickets.md and AGENTS.md.

Decide ACCEPT, ACCEPT WITH FOLLOW-UP, or FIX REQUIRED. Check acceptance criteria,
scope, dependencies, software checks, actual manual results, and separate AI
quality evidence where applicable. Identify anything still unverified.

If fixes are required, prepare a correction handoff for the same ticket.
If accepted, identify the authorized merge and post-merge documentation updates:
- Mark the ticket COMPLETE after merge
- Update docs/Repo_Current_State.md to the actual merged state
- Record follow-ups and promote eligible tickets to READY
Then prepare exactly one next-ticket handoff. Do not implement it automatically.
```

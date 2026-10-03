# Repository Current State

- **Last updated:** 2026-10-02 (America/Los_Angeles)
- **Accepted baseline branch:** `main`
- **Repository phase:** Planning only; application not initialized

This is a snapshot of repository reality, not a list of implemented future features. Update it after accepted implementation tickets are merged. Inspect Git for the live working branch and uncommitted changes.

## Current MVP goal

Build a research-paper learning application centered on guided reading, structured comprehension questions, free-response answers, rubric-based AI grading, and useful feedback. Introduce persistence only after the core loop works.

## Ticket state

- **Completed tickets:** None.
- **In-progress ticket:** None.
- **Next recommended ticket:** T0001 — Project Skeleton (`READY`).
- **Implementation reports awaiting acceptance:** None.

The planning setup is baseline documentation, not completion of T0001.

## Current repository structure

```text
Exposure-reserach-question-generator/
├── .git/
├── README.md
├── AGENTS.md
└── docs/
    ├── MVP_Technical_Design.md
    ├── Tickets.md
    ├── Repo_Current_State.md
    ├── Manual_Verification_Guide.md
    ├── Known_Issues_And_Followups.md
    └── Codex_Ticket_Handoff_Template.md
```

There is no `src/`, `package.json`, application, or sample PDF yet.

## Dependencies and scripts

- **Runtime dependencies:** None.
- **Development dependencies:** None.
- **Available scripts:** None. T0001 will establish and document actual commands.

## Current architecture and data flow

No executable architecture or data flow exists. The planned architecture is browser UI → Next.js server functions → OpenAI API, with Supabase/PostgreSQL introduced later. Planned responsibilities are separate extraction, section detection, guide generation, question generation, and grading.

Planned flow: PDF → extracted text → sections → guide → reading → questions → answers → grading → feedback.

## Verification status

- **Build:** Not applicable; application not initialized.
- **Lint/type checks:** Not applicable; no application tooling exists.
- **Automated tests:** None.
- **Application manual verification:** Not applicable; no application exists.
- **Planning baseline:** Passed checks for all eight required files, relative document links, whitespace, balanced code fences, all 13 ordered ticket IDs, required ticket fields, dependency order, `codex/` branch prefixes, and initial statuses. Git history records the baseline commit; no application checks are implied by that commit.

## Known issues and constraints

No implementation bugs have been observed because there is no implementation. See [Known Issues and Follow-ups](Known_Issues_And_Followups.md) for deferred decisions.

Do not implement recommendation, external paper search, vector databases, agents, advanced analytics, authentication, social features, fine-tuning, or additional AI frameworks without a new approved ticket.

## Recent changes

- Established the lean eight-document planning baseline.
- Defined the one-ticket → implementation → verification → review → merge → state update loop.
- Defined T0001–T0013; only T0001 is `READY`.
- Added the reusable handoff and a concrete T0001 prompt.

## Next decision

Hand off T0001 on `codex/t0001-project-skeleton`. Review its completion report and actual manual verification before acceptance and merge. Then update this snapshot and the ticket statuses; do not automatically begin T0002.

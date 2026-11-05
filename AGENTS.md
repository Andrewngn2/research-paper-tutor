# Repository Rules

## Project

This repository contains an MVP for an AI-assisted research paper learning application. The core experience is:

1. A user provides a research paper.
2. The application extracts and structures its content.
3. The application guides the user section by section.
4. It generates comprehension questions grounded in the paper.
5. The user answers the questions.
6. It evaluates answers against a rubric.
7. It provides feedback and records learning progress when persistence is introduced.

The MVP focuses on guided reading, question generation, answer evaluation, and learning feedback. Recommendation, social features, advanced analytics, and autonomous agents are outside scope unless explicitly introduced by a ticket.

## Before implementation

Read this file once per task. Locate the selected ticket with `rg` and read its section in `docs/Tickets.md`, not the entire roadmap. Check `git status` and inspect only the code, tests, and documentation related to that ticket. Read `docs/MVP_Technical_Design.md` when an architectural or learning-flow decision needs it; read the shared rules in `docs/Manual_Verification_Guide.md` and only the active ticket's `docs/verification/<ticket>.md` when planning or recording verification. Completed tickets and old evaluations are in `docs/archive/`; do not read them unless the task names an archived ticket. `docs/Repo_Current_State.md` is the accepted baseline, so consult its relevant section when the branch history or existing behavior is unclear. Look up recorded issues by ID or topic as needed.

Prefer targeted searches (`rg -n`, `rg --files`), bounded excerpts, and concise tool output. Reuse facts already established in the current chat or handoff instead of rereading the same files. For subagents, give each one a narrow file and decision boundary; avoid sending the entire conversation or assigning overlapping repository audits. The user's explicit instructions take precedence over repository guidance.

## One ticket only

Implement exactly one approved ticket at a time. A handoff naming a `READY` ticket authorizes that ticket's implementation, not the rest of the roadmap. If no ticket has been selected, establish the handoff before implementing application functionality.

Do not implement future-ticket functionality. Respect the ticket's allowed areas, do-not-touch boundaries, requirements, non-goals, and acceptance criteria. Report later work as follow-ups. Do not modify unrelated files or refactor unrelated code.

Use the ticket's `codex/` branch. Normally only one ticket is `IN_PROGRESS`. After implementation and verification, use `VERIFY` pending review. Use `COMPLETE` only after acceptance and merge to `main`. Do not merge or start the next ticket unless authorized.

## Architecture and dependencies

The planned stack is Next.js, React, TypeScript, the OpenAI API, Zod for structured AI response validation, and Supabase/PostgreSQL when persistence is ticketed. These are planned dependencies, not permission to install all of them now.

Do not introduce new frameworks, architectural layers, state management libraries, agent frameworks, vector databases, queues, background workers, additional API providers, or third-party dependencies unless concretely required by the current ticket. Prefer existing dependencies and platform APIs. Explain every added dependency in the completion report.

Do not introduce LangChain, LlamaIndex, Pinecone, or equivalent abstractions without a future ticket explicitly requiring them. Do not create Codex skills until a repeated workflow justifies a separate request.

## AI responsibilities

Keep capabilities separate, with focused functions such as `extractPaper()`, `splitIntoSections()`, `generateSectionGuide()`, `generateQuestions()`, and `gradeAnswer()`. Do not create one oversized AI agent for the entire application.

Use validated structured data for question generation, guides, and grading. Validate schemas before application code consumes the results. Do not parse arbitrary prose when structured output is appropriate.

Keep questions and grading grounded in the supplied paper content. Preserve source section references and supporting text where appropriate. Do not silently substitute general model knowledge for paper evidence.

Keep credentials server-side. Application code controls learning stages and navigation; the LLM does not autonomously control progression.

## TypeScript and code quality

Use strict TypeScript and explicit domain types. Avoid `any`, unnecessary type assertions, suppressed TypeScript errors, and duplicated interfaces for the same domain object.

Prefer small functions, clear naming, simple data flow, explicit dependencies, and deterministic logic where possible. Avoid premature abstraction.

## Verification

Run applicable type checks, lint, meaningful automated tests, and a production build when those commands exist. Do not invent a passing result for a missing script or unavailable service. State what was not run and why.

Every implementation ticket needs practical manual verification steps. A build alone does not verify user-facing behavior. Record software correctness separately from AI educational quality. Follow `docs/Manual_Verification_Guide.md` and record results in `docs/verification/<ticket>.md`.

## Documentation and discoveries

Do not rewrite planning documents unless the ticket permits it. Ticket handoffs normally allow updating that ticket's status and recording verification and discovered follow-ups, without changing other tickets' scope or architecture.

Record unrelated bugs, architecture concerns, cleanup, security concerns, and future features in `docs/Known_Issues_And_Followups.md` or the completion report. Do not implement them automatically.

`docs/Repo_Current_State.md` describes the accepted, merged repository state. Update it after verified tickets are accepted and merged, not as a speculative roadmap. At implementation completion, identify the documents that need updating.

## Required completion report

Every ticket implementation ends with these fields:

1. **Summary:** what was implemented.
2. **Files Changed:** all created, modified, and deleted files.
3. **Dependencies:** packages added or removed, with reasons; state none when applicable.
4. **Commands Run:** implementation and verification commands actually executed.
5. **Build/Test Results:** lint, tests, type checking, and build results, including skipped or unavailable checks.
6. **Manual Verification:** exact steps, observed results, and steps still awaiting a human.
7. **Scope Confirmation:** confirm only the requested ticket was implemented and identify any deviation.
8. **Risks / Limitations:** known limitations introduced or discovered.
9. **Follow-Ups:** proposed future work without implementing it.
10. **Documentation Updates:** documents updated now and documents to update after acceptance and merge.

The goal is one small, correct, understandable, verifiable change at a time.

# Research Paper Tutor

An MVP for learning from research papers through guided reading, paper-grounded comprehension questions, free-response answers, rubric-based grading, and learning feedback.

This repository currently contains the implementation plan only. There is no application, package configuration, or installed dependency yet.

## Start here

- [Repository rules](AGENTS.md)
- [MVP technical design](docs/MVP_Technical_Design.md)
- [Ticket roadmap](docs/Tickets.md)
- [Current repository state](docs/Repo_Current_State.md)
- [Manual verification guide](docs/Manual_Verification_Guide.md)
- [Known issues and follow-ups](docs/Known_Issues_And_Followups.md)
- [Codex ticket handoff template](docs/Codex_Ticket_Handoff_Template.md)

## Operating loop

1. Make product and architecture decisions in the planning chat and capture them in the design and tickets.
2. Choose one `READY` ticket and produce its handoff using the template.
3. Create the ticket's implementation branch from the accepted `main` state. Implement only that ticket.
4. Run the applicable checks and follow the ticket's manual verification steps. Report actual results and anything not checked.
5. Produce the required completion report and move the ticket to `VERIFY` for review.
6. Review the report against acceptance criteria and unexpected scope or dependencies. Record `ACCEPT`, `ACCEPT WITH FOLLOW-UP`, or `FIX REQUIRED`.
7. After acceptance and merge to `main`, mark the ticket `COMPLETE`, update the repository state, and promote eligible dependent tickets to `READY`.
8. Prepare the next handoff. Do not automatically start another ticket.

Acceptance review belongs in the planning chat or PR review. Implementers must not treat successful checks as acceptance or claim an unmerged ticket is complete.

## Next action

Hand off **T0001 — Project Skeleton**. The first handoff is included in the [template](docs/Codex_Ticket_Handoff_Template.md#first-handoff--t0001).

There are no setup or build commands yet. T0001 will add and document the applicable commands.

## MVP boundary

The first complete learning loop is T0010. Persistence and basic saved results follow in T0011–T0013. Recommendations, external paper search, vector databases, authentication, social features, adaptive curricula, and autonomous agents require separate future tickets.

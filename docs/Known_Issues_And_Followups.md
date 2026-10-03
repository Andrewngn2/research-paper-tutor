# Known Issues and Follow-ups

Last updated: 2026-10-02 (America/Los_Angeles).

## Observed implementation issues

None recorded. There is no application yet; this is not a claim that an implementation has been tested.

## Deferred decisions

| ID | Decision / follow-up | Owning ticket | Current state |
| --- | --- | --- | --- |
| F001 | Choose compatible runtime and dependency versions and actual setup/check commands | T0001 | Pending |
| F002 | Select PDF extraction library and execution placement; document text-PDF limitations | T0003 | Pending |
| F003 | Select one public/open sample paper, record provenance/reuse terms, and commit fixture | T0003 | Pending |
| F004 | Choose server-side model configuration and bounded internal provider verification | T0005 | Pending |
| F005 | Specify question-quality acceptance standard before collecting the 25 samples | T0006 | Pending |
| F006 | Define persistence access boundary without introducing authentication or publicly exposing attempts | T0011 | Pending |
| F007 | Define repeated-attempt counting and score normalization for basic results | T0013 | Pending |

These entries are reminders for existing ticket decisions, not authorization to implement them early.

## Recording a discovery

Append a concise entry with:

- ID and title.
- Ticket/branch where observed.
- Reproduction steps or supporting evidence.
- Impact and whether it blocks the current ticket.
- Proposed owning ticket or a request for a new ticket.
- Status: open, deferred, or resolved; include verified resolution when closed.

If the issue is outside the active ticket, report it instead of silently expanding scope. Do not store credentials, personal answers, or unpublished paper content in an issue entry.

## Future work

The excluded feature list is maintained in `Tickets.md`. Add new future work only through a planning decision and a scoped ticket. Do not create skills, broad fixture suites, or additional process documents simply because they may be useful later.

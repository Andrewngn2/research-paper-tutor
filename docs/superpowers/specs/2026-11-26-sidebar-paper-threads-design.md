# Sidebar paper threads — design

Date: 2026-11-26 · Branch: `codex/sidebar-paper-threads` (from `codex/fix-research-split-breakpoint`, which is GitHub
`main` plus the research split and sidebar-title fixes)

## Intent

The owner wants to hop back into an old conversation about a paper straight from the left sidebar, the way Claude's
sidebar opens a project to show its conversations. Today the sidebar's Papers list only opens a paper; past
conversations are buried (lesson questions inside each section, research chats behind a picker on the Research page
that always opens the newest chat).

"Conversations" means both kinds the app saves (owner decision, 2026-11-26):

- **Lesson questions**: the reader questions asked while reading a lesson section (T0027). Saved in the workspace's
  `progress`, per section, at most 20 per section (`MAX_READER_HISTORY`), each with `id`, `askedAt`, `question`.
- **Research chats**: "Ask the tutor" conversations on the research copy of the paper (Milestone 16). Stored in
  `conversations` / `conversation_papers` / `messages`; a conversation's `title` is usually null, and the UI labels it
  "Started <date>".

## Goals

1. Each paper row in the sidebar's Papers tree (`src/components/folder-tree.tsx`) gets a disclosure arrow. Opening it
   lists that paper's research chats and lesson questions.
2. Clicking an item opens exactly that conversation: the research page with that chat loaded, or the lesson section
   with that question's answer showing.
3. The sidebar loads as fast as today: nothing extra is fetched until a paper is opened.

## Non-goals

- Research-only papers that have no lesson are not added to the sidebar; they stay on the Research page.
- No renaming, deleting, pinning or searching of chats or questions; no "new chat" from the sidebar.
- No new database tables, columns or migrations.
- No arrows in the collapsed (icon-only) sidebar.

## Anti-goals (a failure even if it works)

- Slowing down the sidebar's first load or every page load.
- Showing anything that is not the signed-in user's own (another account's workspace or chats).
- Showing research chats, or linking to the research page, while the research workspace is switched off
  (`RESEARCH_WORKSPACE_ENABLED` unset, as in production today).
- A link that opens the wrong chat or question silently (an unknown id falls back to today's default view).

## Approaches considered

1. **Load per paper when its arrow is opened (chosen by the owner).** One new server route returns one paper's lesson
   questions and matching research chats; the sidebar fetches it on first expand and keeps it for the session.
   Light sidebar load; the lesson-to-research match stays on the server.
2. Load everything with the sidebar's summary list. Instant dropdowns, but every page load reads all lesson progress
   and all chats, even when no dropdown is opened.
3. Reuse existing routes from the browser. No new server code, but the lesson route returns the paper's full text (up
   to a million characters) just to list a few questions, and the research match would run in the browser.

## Design (decided)

### Route: `GET /api/papers/{paperId}/threads`

Signed-in only (`requireApiUser`), service-role client on the server, the caller's own workspace only (looked up by
`user_id` and `id`; another account's or a malformed id is 404 `PAPER_NOT_FOUND`). `Cache-Control: private, no-store`.

Response:

```ts
{
  lessonQuestions: Array<{ sectionId: string; sectionTitle: string; questionId: string; question: string; askedAt: string }>;
  research: null | { paperVersionId: string; chats: Array<{ conversationId: string; label: string; updatedAt: string }> };
}
```

- `lessonQuestions`: every reader question in the workspace's `progress`, across sections, newest first by `askedAt`.
  `sectionTitle` is the section's plain title (`plainTitle`, F106). Each item also carries `linkable: boolean`: true
  only when its saved `sectionId` is a row the lesson page can open with that history today (a navigable outline row
  whose own `progress.sections[id].readerQuestions` holds it). A question saved under a section the outline now
  skips, merges or un-merges is still listed, without a link, with the note "section hidden in your outline"
  (*builder's call, from the review*: opening another section would show the wrong history).
- `research`: `null` when the research workspace flag is off, when the workspace is not an arXiv import, or when no
  match is found. Otherwise the match is (*builder's call*: this branch is from `main`, which has no
  `paper_workspaces.paper_version_id`; when T0058a merges, the route reads that link first and falls back to this): the workspace's `paper_metadata.arxivId` and `version` → `papers.arxiv_id`
  and `paper_versions.version` → a row in the caller's `library_items` for that version (no library row, no match:
  chats are only reachable through the library). `chats` are the caller's conversations that include that paper
  version (single- and multi-paper), newest first by `updated_at`, at most 20.
- A chat's `label` is its `title` when set, else its first question (the earliest `messages.question` in it), cut to
  80 characters at a word boundary with "…"; a chat with no messages is left out.

### Sidebar UI

- In `folder-tree.tsx`, each paper row gets a chevron button before the document icon (`aria-expanded`,
  `aria-controls`, label "Show conversations about <plain title>"). The row link still opens the paper.
- Every opening fetches the route again (*builder's call, from the review*: the tree stays mounted, so a list kept
  for the session would miss questions and chats asked since). The last list stays visible while it refreshes; the
  first load shows a short "Loading…" line. Open/closed state is in component state; a reload starts closed. On error: "Couldn't load conversations" with a retry button.
- The opened list shows two small groups, each newest first, each hidden when empty:
  - **Chats** (research): the label and a relative time (`formatRelativeTime`).
  - **Lesson questions**: the question (one line, ellipsis) and the section title in muted text.
  - Each group shows 5 items, then "Show all (N)" which expands that group in place.
  - Both empty: "No conversations yet."
- Keyboard: the chevron is a button (Enter/Space toggles); items are links; Escape is not needed (it is a disclosure,
  not a menu).

### Deep links

- Research chat: `/dashboard/research/{paperVersionId}?conversation={conversationId}`. `research-chat.tsx` loads that
  conversation instead of the newest when it is in the paper's conversation list; otherwise it loads the newest, as
  today. The check fetches that conversation directly (`getConversationDetail`) and confirms it includes this paper
  version, rather than looking in the picker's first page (which can miss it). Switching chats in the existing picker
  afterwards works as today.
- Lesson question: `/dashboard/papers/{paperId}?section={sectionId}&question={questionId}`. The lesson page opens
  that section (as if chosen in the outline) and shows that reader question's answer, scrolled into view. An unknown
  section or question falls back to today's behavior for that paper.
- The query parameters only select what opens; they never change saved progress beyond what opening a section
  already does today.

## Ticket

Shipped as its own ticket card (T0083, sidebar paper threads) in `docs/Tickets.md`, with
`docs/verification/T0083.md`, per `AGENTS.md`; this document is its design.

## Testing

- Unit tests (node:test, as the repo does): the route's mapping (questions across sections newest first, plain
  section titles, the 80-character label rule, chats without messages left out), the flag-off and no-match cases
  (`research: null`), and ownership (another user's paper is 404), with a recording Supabase client like
  `tests/workspace-pdf.test.mts`.
- Deep-link parsing: valid, unknown and missing ids.
- Browser check in the local preview (disposable project): expand a paper with both kinds, open a chat and a question,
  and expand one with none.

## Left to the builder

Icons and exact styling within `paper-upload.module.css`'s workspace tokens; where the pure mapping functions live;
how the lesson page scrolls to and highlights the question; the SQL shape of the chat lookup (one RPC-free query or
two, within the existing grants); whether the route reuses `listConversations`.

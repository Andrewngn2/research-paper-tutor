# Laws of UX refinement — audit and verification

Not a roadmap ticket. The owner asked for it directly (frontend UX and presentation only), on branch `codex/ux-laws-refinement`, which starts from `codex/release-candidate-t0019-t0025` @ `e7a590e`. No API, schema, auth, or learning-flow logic changed. The one non-presentation change is a client-side arXiv input normalizer. The server still validates every URL with the same `parseArxivUrl()`.

## Phase 1 — Audit (prioritized)

| # | Area | Law(s) | Friction | Change | Benefit | Risk |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Dashboard arXiv input | Postel | `type="url"` + `required` let the browser reject `2401.12345`, `arXiv:2401.12345`, and `arxiv.org/abs/…` with a generic native message | Text input with `inputMode="url"`. `normalizeArxivInput()` expands an unambiguous ID or a link without `https://` into a full URL and writes it back into the field, so the change is visible | Students can paste what they have | Low: the server is unchanged and still validates |
| 2 | arXiv errors | Proximity, Peak-End | Errors appeared several sections below the input, in grey body text | Inline error under the input, with `aria-invalid` / `aria-describedby` and focus returned to the field | The student sees the error where they typed | Low |
| 3 | All errors | Similarity, Von Restorff | `.error` looked like ordinary muted text | The error palette from the auth pages (red left rule, tinted background) is reused for errors, grading/guide failures, and save conflicts | Errors are noticeable and consistent | Low |
| 4 | Version and regeneration controls | Hick, Tesler | Up to 6 secondary buttons and selects sat beside the primary step action at all times | Moved into a collapsed **Saved versions and regeneration** disclosure with an AI-allowance note | One clear next action | Low: every control is still there |
| 5 | "Retry question request" | Hick, correctness of feedback | It appeared for any `error` (for example a bad URL or a file error) | Question-generation errors now have their own `questionError`, shown in the learning panel next to the retry button | The retry button only appears when it applies | Low |
| 6 | Add-paper area | Proximity, Hick | The "Or upload a PDF" option sat below the library and the heading, away from the link input. Two paragraphs repeated the data notice | The PDF option, opt-in, and extract button moved into the add-paper section. The notices were merged into one without losing any facts | One place to add a paper | Low |
| 7 | Stage display | Miller, Jakob | Raw enums ("checkpoint", "NEXT SECTION") appeared in three places | Human labels (`STAGE_LABELS`). A 4-step indicator (Guide → Read → Answer → Review) with `aria-current="step"`. The duplicate stage line was removed from the heading | The student doesn't have to remember where they are | Low: display only; the app still controls the stages |
| 8 | Empty states | Cognitive load, first use | The progress strip showed "Select and extract / — / Not started" before any paper. The empty learning panel was vague | The strip appears only with a paper. The empty panel shows a 3-step "How it works". Smaller empty viewer | A calmer first screen that explains itself | Low |
| 9 | Save status | Doherty, noise | A tinted bar was always shown, even when it had nothing to say ("idle") | A compact "All changes saved" line. Failures and conflicts use the error box | Feedback without noise | Low |
| 10 | Loading | Doherty | Guide generation and question generation from the panel showed only a button label change. The question status appeared at the top of the page | Inline spinner status lines (`.working`, with a reduced-motion fallback) next to the control that started them. The button reads "Importing…" during an import | Visible progress where the student is looking | Low |
| 11 | Completion | Peak-End | Finishing a paper showed one plain sentence | A completion panel: answer count, average score, concepts to revisit, **See your learning results**, **Start another paper** | A clear end and a next step | Low |
| 12 | Reading density | Aesthetic-usability, accessibility | The guide was 12px, source evidence 10px, questions 13px, the textarea 12px | Guide 14px, evidence 12px, question 15px, answer 14px. Small labels now at least 11–12px | Easier reading of dense academic text | Low, but visible: type is slightly larger |
| 13 | Targets | Fitts | Secondary buttons were about 30px tall. Question navigation and submit were 38px. PDF page buttons were 34px | Min 40–44px. Question navigation reads "← Previous / Next →" | Easier to click and tap | Low |
| 14 | Focus | Accessibility | Light pages inherited the landing's light-grey focus ring (#c1c1c1, low contrast). `summary` had no style | A dark ring (#252720) on the dashboard and auth pages for links, buttons, summaries, and fields | Visible keyboard focus | Low |
| 15 | Research questions | Hick, proximity | Shown above the Guide/Questions toggle in both views | Shown in the Questions view, after the checkpoint | The guide view stays focused | Low |
| 16 | Results | Hick, safety | **Delete all saved attempts** was the first control in results | Moved to the end of the results section, with an explanation | A destructive action is no longer the focal point | Low |
| 17 | Current paper | Peak-End | The heading showed the filename for arXiv papers, and the preview repeated the title | The heading shows the arXiv title. The preview shows authors, source, and abstract | An approachable introduction to the paper | Low |
| 18 | Login mode switch | Jakob, accessibility | Buttons used `aria-current="page"`, under 44px | `aria-pressed` in a labelled group, 44px tall, "Create an account" | A standard toggle pattern | Low |
| 19 | Landing hero / begin section | Jakob, first use | The hero didn't say what the app does. The begin widget said "Select one PDF" (arXiv is now the main path) | One concrete sentence about the workflow. CTA "Start with an arXiv paper". Begin widget copy updated | Students understand the app in one read | Low: headline and visuals unchanged |

Not changed, recorded as follow-ups: F015 (library cards need the arXiv title, which requires an API field), F016 (FEEDBACK → REVIEW extra click, a flow change), F017 (`/data-handling` has no header).

## Phase 3 — Verification

| Check | Result |
| --- | --- |
| `npm run lint` | Pass (exit 0, 0 warnings) |
| `npm run typecheck` | Pass |
| `npm test` | Pass, 106/106 (rerun after the fixes) (adds the `normalizeArxivInput` test: accepted forms, untouched inputs, look-alike hosts still rejected) |
| `npm run build` | Pass. Existing F014 pdfjs warning only |
| Landing, 1280px | Pass: new hero sentence and CTA render; headline and visuals unchanged |
| Landing, 375px | Pass: no horizontal overflow (`scrollWidth` 375) |
| Login, 1280px and 375px | Pass: "Log in / Create an account" toggle, 44px tall; keyboard Tab gives a dark solid focus ring (`rgb(37, 39, 32)`, `:focus-visible` true); no overflow |
| Dashboard first use, 1280px (signed in as the owner) | Pass: add-paper area first; collapsed "Or upload a PDF instead"; one merged data notice; "How it works" empty panel; no progress strip before a paper is open |
| Invalid input `arxiv.org/abs/2413.99999` + Enter | Pass: the browser doesn't block the form; an inline red error appears under the field; `aria-invalid="true"`; `aria-describedby` includes the error; focus stays in the field. The first wording came from the shared validator and didn't mention IDs, so the browser now shows its own message (the server message is unchanged) |
| Bare ID `1706.03762v7` + Enter | Pass: the field is rewritten to `https://arxiv.org/abs/1706.03762v7`, and the existing library paper is restored (duplicate, so no AI generation). The heading shows "Attention Is All You Need"; then "All changes saved to your account", the author list, and the stage label "Answering questions" |
| Learning panel | Pass: 4-step indicator with Answer current; question card "Question 1 of 4"; larger question and answer text; research questions after the checkpoint in the Questions view |
| Versions disclosure | Pass after a fix: `display:flex` had hidden the disclosure marker in Chrome, so a ▸ marker was added that rotates when open. Opens with Enter, with a dark solid focus ring |
| Guide view for an arXiv section with no guide | **Fixed a dead end:** the Guide view was empty because arXiv imports skip the Preview stage. It now explains this and offers **Prepare reading guide**. The button itself wasn't clicked (it spends AI allowance) |
| Dashboard, 375px | Pass: `scrollWidth` 375 and no element wider than the screen; full-width submit; stepper and versions controls fit |
| Not exercised | The completion panel (needs every section finished), live import progress for a new paper (needs a new import and spends AI allowance), and PDF upload |

AI educational quality: not affected; no prompts, schemas, or grading changed.

## Follow-up — GitHub-inspired three-column dashboard

The owner asked for this directly, on the same branch. It restructures `/dashboard` into a top bar, a library sidebar on the left, the workspace in the center, and paper details on the right. Colors, type, and component styles are unchanged. No API, schema, auth, or ingestion change.

| Area | What it shows / does | Data source |
| --- | --- | --- |
| Top bar | Wordmark, "/ Workspace", and an avatar button (the email's initial) that opens a menu: signed-in email, Change password (existing reset flow), Data and privacy, Home, Sign out. Escape and outside clicks close it; focus returns to the avatar | Supabase session (existing `AuthNav`, new `variant="menu"`) |
| Left sidebar | "Your papers", a **New** button (focuses the explore input), a "Find a paper…" filter, "Recent papers" (8, then "Show all"), title plus arXiv ID or "Uploaded PDF" plus a relative "Updated" time, current paper highlighted, Load more, workspace jump links, Refresh | `/api/papers` summaries, sorted on the client by `updatedAt` |
| Center | "Your research workspace", **Explore a new paper** (same ingestion and validation), **Continue learning** (3 most recent: saved-answer count and the last answered section, from real attempts; Resume or "Open below"), then the open paper's workspace and learning results | Existing hooks; `/api/attempts` |
| Right sidebar | About this paper (title, 5-line abstract with "Read full abstract", authors with "+N more", published date, arXiv ID, text source, categories, View on arXiv); Learning context (last updated, current section, stage, saved answers, average score, what's saved, concepts answered well / needing review); Quick actions (Resume learning, View on arXiv, Open original PDF) | `PaperWorkspace.metadata`, progress, attempts |
| Landing | The fake "Choose a paper / Select one PDF" picker in the closing section is replaced by one "Start with an arXiv paper" button with a log-in note | — |

Intentionally left out, because the app doesn't have them: global search (no cross-app search exists; the sidebar filter covers the library), theme/appearance settings (the dashboard is light only), save/unsave (every opened paper is saved; deletion is F012), and invented progress metrics.

Layout: 272px | flexible | 300px at 1280px and wider. Below 1280px the details panel moves under the workspace. Below 860px everything stacks (library first, without the jump links). The source pane and the learning panel sit side by side when the center column is at least 940px wide (a container query), and stack otherwise. At 1440px they stack; at 1920px they sit side by side.

| Check | Result |
| --- | --- |
| `npm run lint` / `npm run typecheck` | Pass |
| `npm test` | Pass, 108/108 (adds `paper-display.test.mts`: title/ID split, `.pdf` cleanup, relative time) |
| `npm run build` | Pass. Existing F014 warning only |
| 1440px, signed in | Pass: three columns; avatar menu opens (mouse and Enter), closes with Escape, and focus returns to the avatar; sidebar filter "attention" → 1 result, "diffusion" → "No loaded papers match"; Resume and sidebar clicks open the paper and scroll to it, the sidebar marks it current, and the right panel fills with real metadata (8 authors as 4 + "+4 more", June 12 2017, 1706.03762v7, cs.CL / cs.LG) |
| Fixed during verification | Left sidebar background now fills the viewport height; "Read full abstract" and "View on arXiv" are on separate lines; opening a paper scrolls only after it renders (it was scrolling before the heading existed) |
| 1920px | Pass: source and learning panels side by side (697px / 570px) |
| 1100px | Pass: two columns, details below, no overflow |
| 375px | Pass: `scrollWidth` 375; jump links hidden; **New** focuses the explore input |
| Landing | Pass: no file input or PDF wording in the closing section; CTA links to `/dashboard` |
| Not exercised | Empty-library state for a brand-new account, Load more with more than 20 papers, sign out from the menu (not clicked so you stay signed in) |

## Follow-up — dark mode, flatter surfaces, less subtext

The owner asked for a dark mode, fewer cards and nested cards, more abstract details used with restraint, and only essential subtext. The requested "frontend design" skill isn't installed in this environment, so the work follows general design principles directly.

- **Dark mode.** Every workspace and account color is now a `--ws-*` token (`globals.css`), with a warm near-black palette that matches the landing page. "Auto" follows `prefers-color-scheme`. **Light** and **Dark** in the avatar menu override it and are stored in `localStorage` (`rpt-theme`). An inline `<head>` script (`THEME_BOOTSTRAP_SCRIPT`) applies the stored choice before first paint. Native controls follow through `color-scheme`. The landing page stays dark by design.
- **No nested cards.** `paper-upload.module.css` was rewritten from about 1,000 lines of layered overrides to a single token-based sheet. Sections are separated by spacing and hairlines. Messages use a left rule instead of a tinted box. The Guide/Questions toggle is now underline tabs, feedback is an accent rule, and results are bare stat figures. Borders remain only on real objects: inputs, the PDF page, and the account menu.
- **Abstract details.** A faint level-set contour with a dashed descent path beside the heading (it echoes the landing page's gradient-descent motif and is hidden below 700px). Italic glyph markers on section titles (∂ explore, ∫ continue, ∑ results), and lowercase-roman numerals in the first-use steps.
- **Subtext removed.** Greeting subtitle, explore help paragraph, PDF "Have the PDF already?" copy, five stage instructions (the stepper shows the stage), guide preamble, "Questions from…", viewer notes, results intro, danger-zone sentence, regeneration note, the login page's explanatory paragraph, the sidebar workspace links, and the success notices for opening, importing, and regenerating. The data notice is now one sentence and a link. Status messages are shortened ("Saved", "Grading against the paper…"). Errors, the abstract-only warning, the legacy-claim warning, and every confirmation dialog are unchanged.

| Check | Result |
| --- | --- |
| `npm run lint` / `npm run typecheck` | Pass |
| `npm test` | Pass, 109/109 (adds `theme.test.mts`) |
| `npm run build` | Pass. Existing F014 warning only |
| Class coverage | Every `styles.*` class used by the five components exists in the new sheet (scripted check, 0 missing) |
| Light, 1440px | Pass: flat layout; question view reads as one surface. Contrast on the page background: text 13.8, secondary 7.7, muted 4.64, danger 8.5, warning 8.1, accent 5.2 (all at least 4.5:1) |
| Dark, 1440px | Pass: background `#121311`; paper, results, and menu render correctly. Contrast: text 15.5, secondary 10.0, muted 5.83, danger 10.3, accent 8.6 |
| Theme override | Pass: system dark + **Light** → `data-theme="light"`, light background, persists after reload. Reset to Auto afterwards |
| Login, dark | Pass: themed panel, inputs, and primary button; story panel unchanged |
| Dark, 375px | Pass: `scrollWidth` 375 |
| Fixed during verification | The save status line crowded the "Original paper" label |

## Follow-up — separate pages, motion, thinking orbs

The owner asked for each feature on its own page, more motion on buttons, and "thinking orbs" while AI responses are pending.

**Pages.** `/dashboard` (home: explore a new paper and continue learning), `/dashboard/papers` (library with search), `/dashboard/papers/[paperId]` (reader, guide and questions, and paper details), `/dashboard/results` (saved answers grouped by paper, with per-attempt delete, delete-all, and the older-attempt claim). Each page sets its own `<title>`.
- **Shared state across pages.** The workspace (`PaperUpload`) is mounted once in `app/dashboard/layout.tsx`. Next.js keeps a layout mounted across its child pages, so drafts, in-flight guide/question/grading requests, and a selected PDF survive navigation; the page files carry only metadata. The layout now does the sign-in check that `dashboard/page.tsx` used to do, and the existing proxy matcher already covers `/dashboard/:path*`.
- **Opening a paper from its URL.** The paper URL opens its paper once the workspace is idle (`useEffectEvent`, at most once per visit, so a failed open doesn't loop). An arXiv import or PDF save navigates to the new paper's page before question generation continues there.
- **Unchanged.** Login still returns to `/dashboard` only (`safeDashboardReturnTo` is deliberately unchanged). The client-side session check in `AuthNav` now covers every `/dashboard/*` path.
- **Navigation.** The left sidebar is now navigation: **New paper**, Home / Library / Results (current page marked), and the 5 most recent papers as links. Below 860px it becomes a horizontal tab row.

**Motion** (all disabled under `prefers-reduced-motion`): primary buttons lift with a soft shadow and press down on click; secondary buttons lift; arrows nudge forward; the New-paper plus icon rotates; text links draw their underline on hover; the Guide/Questions tab underline slides; the nav's active bar grows in; rows tint and their icon lifts; inputs get a soft focus halo; the avatar scales and its chevron flips; the account menu scales in from its corner and its items shift on hover; the login submit lifts and its arrow nudges. Each page fades up on change and list rows stagger in. The contour mark's descent path drifts slowly and its end point pulses.

**Thinking orbs.** Three softly glowing accent orbs rise in sequence while an AI request is pending: preparing a guide, generating questions (including right after an import), and grading an answer. Non-AI waits (loading the library, fetching from arXiv, extracting a PDF) keep the plain spinner, so the orbs specifically mean "the AI is working".

| Check | Result |
| --- | --- |
| `npm run lint` / `npm run typecheck` | Pass |
| `npm test` | Pass, 110/110 (adds `groupAttemptsByPaper` test) |
| `npm run build` | Pass. Routes `/dashboard`, `/dashboard/papers`, `/dashboard/papers/[paperId]`, `/dashboard/results`. Existing F014 warning only |
| Home, 1440px | Pass: explore and Continue learning only; Home marked current |
| Library | Pass: title "Library | Research Paper Tutor"; 1 row; row hover tint |
| Paper (direct load of its URL) | Pass: opens "Attention Is All You Need", learning panel and details panel present, Library marked active |
| Results | Pass: grouped under the paper (1 answered, 100%); delete-all at the end |
| Back / Forward | Pass: paper → results → back restores the open paper without refetching; forward returns to Results |
| 550px | Pass: tab-row navigation, `scrollWidth` 550 |
| Thinking orbs | Checked by temporarily inserting the orb markup in the browser: `orb-float` animation, 7px orbs, glow renders. A live AI request wasn't triggered, to avoid spending allowance |
| Not exercised | A live import that navigates to the new paper; PDF upload → paper page; empty account; the owner was also clicking in the pane during these checks |

## Follow-up — landing hero: rising paper helix and pointer orbs

The owner asked for the landing page to follow the layout of a reference site (grilledpixels.com/ecommerce: a large headline over a dark stage, with a scroll-driven 3D helix of curved panels rising through the frame). The site screenshots were to be replaced with research-paper imagery, plus floaty orbs that respond to the mouse on the dark background. The headline, copy, buttons, and the rest of the landing page are unchanged.

- **Images.** Only the repository's CC BY 4.0 sample paper is used (Colavizza et al., *PLOS ONE* 2020; see `fixtures/papers/README.md`). Nothing was downloaded. A scratchpad Swift/PDFKit script rendered 5 full pages and cropped Figure 1 and the eight Figure 2 panels into `public/papers/colavizza-2020/` (14 JPEGs, 920 KB). `ATTRIBUTION.md` there records the source, license, and changes, and the hero shows a visible credit line with DOI and license links.
- **Helix** (`paper-helix-scene.tsx`, existing `three` dependency). There are 28 curved panels, each image used twice and each texture loaded once. Scroll progress through a 330svh track raises the helix and turns it about 2.1 revolutions; the pointer tilts it slightly. The scene writes `--helix-progress` so CSS fades and lifts the headline as panels pass over it. Fog dims the far side, and an edge mask softens the top and bottom. Rendering pauses off-screen or in a hidden tab, and the device pixel ratio is capped at 1.75.
- **Orbs** (`orb-field.tsx`, 2D canvas, additive blending). Nine soft orbs drift on slow paths and lean toward the pointer with depth-dependent lag; a light trails the cursor; 70 dust motes part around it and settle back. Touch input doesn't activate the cursor effects.
- **Motion off** (the existing Pause motion toggle, or `prefers-reduced-motion`). The helix holds one composed pose (`STILL_PROGRESS` 0.34), dimmed behind a fully visible headline, the track shrinks to one screen, and the orbs draw one still frame.
- `research-scene.tsx` (the previous gradient-descent hero) is no longer used. It and its tested `gradient-descent` lib are left in place; remove them in a cleanup if wanted.

| Check | Result |
| --- | --- |
| `npm run lint` / `npm run typecheck` / `npm test` / `npm run build` | Pass / Pass / 110/110 / Pass (existing F014 warning only) |
| 1440px, top | Pass: headline and buttons over drifting orbs and dust; attribution line visible |
| Scroll 30% → 60% | Pass: panels rise from below the fold, headline fades out by about 0.25 progress, dense column of figure and page panels; front panels read correctly |
| Pointer | Pass: orbs and cursor light shift between two pointer positions |
| Motion off | Pass: `data-motion="off"`, track 900px (one screen), headline opacity 1, still dimmed helix behind |
| 375px | Pass: `scrollWidth` 375; helix framed by the farther camera |
| Console | No errors |
| Fixed during verification | Front panels were mirrored (UV flip removed); the column was too sparse (radius, spacing, and repetition tightened); orbs brightened slightly |
| Note | Animation checks need the Browser pane visible; it was hidden for one run, so the scene was correctly paused |

## Follow-up — hover-lit panels, a descent orb, and a dark story below the hero

The owner asked for: panels that dim or brighten with hover; the 2D orbs replaced by one particle orb (from a reference image) that bounces around a gradient-descent valley tilting with the cursor, while keeping the rotating papers; the light lower sections folded into the dark background; much less text; and a smaller, more mobile orb.

- **Panels** (`paper-helix-scene.tsx`). Each frame a raycast from the pointer finds the panel under it. That panel eases to full brightness and 1.07× scale, the others dim to 0.38, and with nothing hovered every panel rests at 0.86. Fog was lightened (11→19), so panels read brighter overall.
- **Descent orb** (`descent-orb-scene.tsx`). The valley is the original `lossAt` surface drawn as a 120×84 dot field with four solved level sets; dots near the orb take on its colors. The orb is a 2,600-point Fibonacci sphere with a view-angle rim and an iridescent palette, plus a camera-facing ring and halo shaded in the same palette. Physics: the pointer tilts the valley (±0.30 / ±0.36 rad); gravity is applied in the valley's frame (`a = g_xz + g_y·∇loss`, using `lossGradient`); it rebounds off an elliptical rim and hops on hard hits; it leaves a 90-point descent trail. When the pointer rests, the valley sways on its own. The orb is smaller (radius 0.5) with lighter damping so it travels further. The scene fades as the helix rises. `orb-field.tsx` was removed.
- **Lower sections.** One `#080808` surface to the footer.
  - The approach section is a two-line headline that rises from a mask, then a gradient "descent curve" that draws as you scroll through ∑ ∫ ∞, lighting each step's glyph, node, and title (titles only; no paragraphs).
  - The marquee fades at its edges.
  - Questions are a single large line that builds word by word (blur to sharp), auto-advancing every 4.2s, pausing on hover or focus, with dot controls and a filling progress pill.
  - The finale is "Your next ◯ idea is waiting." with a small spinning iridescent orb and one button.
  - Removed: the hero preface, the feature cards and their paragraphs, the question card and descriptions, the begin-section sentence, and the footer tagline. The hero description is one line.
- **Motion off.** Steps are lit and the curve is drawn, the question doesn't rotate, the orb and valley hold still, and the helix keeps its still pose.

| Check | Result |
| --- | --- |
| `npm run lint` / `npm run typecheck` / `npm test` / `npm run build` | Pass / Pass / 110/110 / Pass (existing F014 warning only) |
| Orb | Renders as a dotted sphere with an iridescent rim; with the pointer held left vs right (scripted pointer events) the valley tilts and the orb rolls across it |
| Panel hover | A scripted pointer sweep at helix progress 0.45 registered a hovered panel (`data-paper-hover="true"`); non-hovered panels dim |
| Story | All three steps light on scroll; curve drawn; glyphs in gradient |
| Questions | Words keep their spaces (fixed during verification); category and progress pill animate |
| Finale | Mini orb glow no longer clipped by the line mask (fixed during verification) |
| 375px | `scrollWidth` 375; steps stack with glyphs on the left |
| Console | No errors |
| Note | The owner was resizing and clicking in the pane during checks, so pointer checks used dispatched events |

## Follow-up — math symbols removed

At the owner's request, all decorative math symbols are gone: the landing steps' ∑ ∫ ∞ (the steps now show only the descent curve, glowing nodes, indices, and titles; on phones a left rule lights instead), the dashboard's ∂ and ∫ section markers, and the login story panel's large ∑. A scripted text check finds none of ∑ ∫ ∞ ∂ on the landing, dashboard, or login pages. Lint, typecheck, 110/110 tests, and the build pass.

## Follow-up — seamless landing background

The owner pointed out a visible step between two shades of black where the sticky hero stage ended. The cause was the hero's own glow (positioned at the stage's bottom edge) and grain layer, both of which stopped with the stage. Fix: the landing uses one base color (`#0f0f0f`) on `html`, `body`, and `.landing`; every section, including the hero stage, is transparent; the stage-only glow and grain (and the glow's GSAP loop) are removed; a single fixed grain layer covers the whole page; and the helix fog matches the base color. Computed backgrounds: `html`/`body`/`.landing` `rgb(15,15,15)`, hero/stage/`#approach` transparent; no `.hero-glow`/`.hero-grain` left in the DOM. Also fixed: the headline line masks clipped descenders ("rereadina") and showed glyph tops before reveal, so masks gained 0.18em of bottom room and words start at 135%. Lint, typecheck, 110/110 tests, and the build pass.

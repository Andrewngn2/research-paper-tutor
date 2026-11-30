# Figures in lessons (T0089): design

Status: approved by the owner on 2026-11-29. A builder review's four questions were settled as Claude's calls in §7. Builds on `main` at `aef53cf` (T0086–T0088 merged).

## 1. Intent

Papers lean on their figures, but lessons today are text only. The arXiv importer even replaces every image with its alt text ("Refer to caption").

The owner wants three things:
- lesson generation should know a section's figures and explain them;
- the learner should see the actual pictures while using the lesson;
- the learner should not have to find the figures in the PDF themselves.

## 2. Goals, non-goals, anti-goals

**Goals**
- For arXiv papers imported from arXiv's HTML (`paper_metadata.extractionMethod === "arxiv_html"`), a unit lesson includes the section's figures:
  - the image itself;
  - its label and caption;
  - a short, grounded explanation from the model, which saw the image.
- Existing arXiv imports get figures the next time a lesson is generated. No re-import is needed.
- Still one AI call per lesson.

**Non-goals**
- PDF uploads, and arXiv papers imported through LaTeX or PDF fallback. These are a later ticket; their lessons stay text only.
- Tables. Tables are already text in the section.
- Figure questions in the graded checks.
- Figures inside background topics.
- Storing image files.
- The research workspace.

**Anti-goals: these count as failure even if the feature works**
- An explanation that invents what the figure shows, or credits the paper with something only the model inferred.
- A broken image or an empty frame that blocks the lesson. A figure that fails to load must degrade to its caption.
- Lessons that fail more often, or a quota spent twice because of images.

## 3. Constraints (verified in code on `main`)

- **arXiv figure markup.** In arXiv HTML, each figure is a `figure.ltx_figure` with an id (`S3.F1`). It holds one or more `img.ltx_graphics` with a relative `src`, plus `width` and `height`, and a `figcaption` with an `ltx_tag` ("Figure 1:").
  - Example: `src="1706.03762v7/Figures/ModalNet-21.png"`, which resolves against `https://arxiv.org/html/` to `https://arxiv.org/html/1706.03762v7/Figures/ModalNet-21.png`.
  - Tables use `figure.ltx_table` and are excluded.
- **Lesson generation.** Lessons come from `generateSectionGuide` in `src/lib/gemini.ts`, through `getOrGenerateSavedArtifact` (`generation-cache-store.ts`) and `loadOwnedPaperSection`.
  - The lesson is `SectionGuide` with `beginner: BeginnerLesson` (version 2, the unit loop).
  - The cached artifact is versioned by `GENERATION_VERSIONS.guide` (`guide-4-unit-flow`).
  - A failed parse triggers one repair call.
- **Images in AI calls.** Gemini image parts already exist. `answerFigureQuestion` sends `inlineData` PNG.
- **Where figures appear.** The Paper step is `step === "reading"` in `src/components/unit-lesson.tsx`. It shows `mainIdea` and the passage, inline or in the side pane.
- **No image blocking.** No Content-Security-Policy restricts `img-src`, so `<img src="https://arxiv.org/…">` loads.
- **Owner decisions already made:**
  - sending a figure image to Gemini without storing it is allowed (T0037 and T0058);
  - loading paper assets from arxiv.org is allowed for any license (T0058b);
  - storing arXiv files is limited to CC licenses (G1). This is why images are hotlinked, not copied.
- **Budget.** The AI budget is 60 calls a day per account. Images add input tokens, not calls.

## 4. Approaches (owner picked 1 on 2026-11-29)

1. **Chosen: collect figures when a lesson is generated, and send the images in the same call.** Figures are stored with the lesson artifact, and the images load from arxiv.org.
2. **Captions only.** Rejected: the model can't explain what is drawn.
3. **Capture figures at import into the stored sections.** Rejected: only new imports would benefit, and stored sections are meant to be immutable.

Copying images into our own storage was ruled out by licensing (G1) and storage cost.

## 5. Design

### 5.1 Finding a section's figures: `src/lib/lesson-figures.ts`, pure

`extractArxivFigures(html: string, versionedId: string): ArxivFigure[]`

- Reads `figure.ltx_figure` elements in document order.
- Skips any figure nested inside another figure: subfigure panels belong to their parent.
- `ArxivFigure` holds:
  - `figureId`: the HTML id, for example `S3.F1`;
  - `label`: the `ltx_tag` text without its trailing colon, for example "Figure 1";
  - `caption`: the figcaption text with the tag removed and whitespace compacted, at most 1,200 characters;
  - `images`: one entry per `img.ltx_graphics`, each with `src`, `width` and `height`;
  - `sectionTitle`: the nearest preceding `h1`–`h6`, computed exactly as `parseArxivHtml` titles a section. That is the compacted heading text, then the same `plainTitle()` and 200-character cut that saved titles go through, so the two compare equal. `parseArxivHtml` starts a section at **every** heading, so a figure belongs to the subsection it appears in. In `1706.03762v7`, Figure 1 belongs to "3 Model Architecture" and Figure 2 to "3.2.2 Multi-Head Attention".
  - `sectionOccurrence`: which occurrence of that title this is (0, 1, …), so that repeated titles such as two "Results" headings stay distinct.
- An image `src` is resolved against `https://arxiv.org/html/` and kept **only** if the result is `https://arxiv.org/html/<versionedId>/…`. Anything else is dropped (no other hosts, no `..` escapes).
- A figure with no kept image is dropped.

`figuresForSection(figures, members: { title: string; occurrence: number; content: string }[]): ArxivFigure[]`

- **Placed figures:** those whose `(sectionTitle, sectionOccurrence)` equals a member's `(title, occurrence)`. A merged unit passes all of its member sections, in order.
- **Referenced figures:** a figure whose label (for example "Figure 1") appears as a whole word in a member's `content`, even though it sits in another section. A section that discusses Figure 1 should show Figure 1.
- **Order and cap:** placed figures first, in document order, then referenced figures in order of first mention, with no duplicates. At most **4 figures**.
- **Occurrence:** a member's occurrence is the number of earlier saved sections with the same title, counted in the paper's saved section order.

The version id comes from the saved paper's metadata (`arxivId` + `version`). The section titles come from the saved section. A merged section needs its members' titles; the builder takes them from the outline (`buildSectionOutline` member ids → saved sections).

### 5.2 Fetching the HTML and images: server only, inside guide generation

- **Which papers.** Only papers with `extractionMethod === "arxiv_html"` and a version id get figures. Everything else is unchanged.
- **The HTML.** The page `https://arxiv.org/html/<versionedId>` is downloaded with the existing arXiv downloader (`createArxivDownloader` with its shared request gate), using its limits (10 MB, abort signal).
  - It is held in a small per-process memory cache keyed by version id: up to 10 papers, 30 minutes.
  - A failed download means **no figures** and a normal text-only lesson. Figures never fail a lesson.
- **The images.** Each figure's first image is downloaded **through the same shared arXiv request gate**, which paces every server request to arXiv: at least 3 s apart, shared with research ingestion. A cap of 3 MB applies per image, and **8 MB in total** across the images sent.
  - Accepted types: `image/png`, `image/jpeg` and `image/webp`, checked by both the response header and the magic bytes. Gemini doesn't accept GIF.
  - Other types, including SVG, GIF and PDF, are not sent to the model. The figure is still shown, with its caption only.
  - The bytes are sent as Gemini `inlineData` and never stored.
  - At most 4 images per call.
- **Time budget.** Collecting figures (HTML plus images) has a **20 s overall deadline**, enforced with one `AbortSignal.timeout`. Whatever is fetched by then is used. A figure whose image wasn't fetched, or a `GATE_BUSY` from the gate, is still shown with its caption only. If the HTML itself isn't fetched in time, the lesson is text only. With the guide call (45 s) and a possible repair (45 s), the total (110 s) stays inside the route's `maxDuration = 120`, with room for overhead.

### 5.3 Generation

- **The request.** `generateSectionGuide` takes an optional `figures` list. The prompt lists each figure as `[figureId] label: caption`, followed by its image part, in that order.
- **What the model returns.** For each figure it was shown: `{ figureId, explanation, lookFor, sourceEvidence }`.
  - `explanation` (≤ 400 chars) says what the figure shows and how it supports the section's main idea.
  - `lookFor` (≤ 200 chars) is one specific thing to notice.
  - `sourceEvidence` is an exact quote from the section or the figure's caption.
- **Grounding rules, added to the prompt.** Describe only what is visible or stated in the caption or section. When reading a value off a plot, say it is approximate. Never present an inference as the paper's finding.
- **Validation in code.**
  - `figureId` must be one of the figures sent, with no duplicates.
  - `sourceEvidence` must appear verbatim in the section text or that figure's caption, checked with the existing quote matcher.
  - A figure explanation that fails validation is **dropped**, not retried. The rest of the lesson stands. A lesson repair, which is a second call, is never triggered by figures alone.
  - If the model returns an explanation for a figure that wasn't sent, that entry is dropped.
- **The repair call.** If the lesson itself needs its one repair call, that call sends **no images**: only the figure ids and captions, and any explanations it returns are dropped. This keeps the repair cheap, because images are never resent.
- **An image the provider rejects.** If the image-bearing request comes back with an HTTP 400 (for example an image Gemini can't read), the lesson retries **once without images**. That retry uses the same single repair slot, so a lesson never uses more than two reserved calls, the same as today. The figures are then shown with their captions only.
- **Storage.** On the lesson (`BeginnerLesson` version 2), an optional `figures` field holds, for each figure shown: `figureId`, `label`, `caption`, `images` (`src`, `width`, `height`), `explanation | null` and `lookFor | null`. The schema stays strict, and older lessons without `figures` still parse.
- **Versioning.** Bump `GENERATION_VERSIONS.guide` to a new prompt and schema version (`guide-5-figures`). Lessons already generated keep working unchanged. A new lesson for a section uses the new version.

### 5.4 What the learner sees

In the Paper step (`unit-lesson.tsx`, `step === "reading"`), after the main idea and before or beside the passage, there's a **"Figures in this section"** list. Each figure shows:

- **The image:** `<img src={arxiv url} width height loading="lazy" decoding="async">`, with `alt` set to the label and caption, never model text.
  - It is constrained to the card width, keeping its aspect ratio from `width`/`height`.
  - A multi-panel figure shows its panels in a row that wraps.
  - The image opens full size in a new tab, using the arxiv.org URL.
- **The caption:** the label in bold, then the caption, then the credit line "From arXiv:<versionedId>".
- **The explanation**, when there is one: the explanation, then "Look for: …", with a collapsible "Where the paper says this" holding `sourceEvidence`. This follows the existing term pattern.
- **When the image fails to load** (`onError`): the frame is hidden, and a text line reads "Image could not load from arXiv. Open it on arXiv" (a link). The caption and explanation stay.

Content flags (T0031) are **not** extended to figure explanations in this ticket. `content_flags.item_kind` is a database CHECK constraint, so a new kind needs a migration. That is recorded as a follow-up.

## 6. Decided by the owner
- arXiv first: HTML imports only.
- Approach 1: figures collected at lesson generation, images sent in the same call, figures saved with the lesson, images loaded from arxiv.org.

## 7. Calls made by Claude (the owner may override)
- At most 4 figures per lesson: those placed in the section, then those it mentions as "Figure N". Only each figure's first image goes to the model; all panels are shown.
- Server downloads go through the shared arXiv request gate, with a 20 s budget for collecting figures. Late or gated images fall back to caption only.
- A cap of 3 MB per image and 8 MB in total; PNG, JPEG and WebP only. SVG and GIF figures are shown but not sent.
- If the provider rejects an image-bearing request (HTTP 400), the lesson retries once without images, using the existing repair slot.
- An invalid figure explanation is dropped, not retried. The repair call sends no images.
- Per-process HTML cache: 10 papers for 30 minutes.
- New prompt version `guide-5-figures`. Old lessons are not regenerated automatically.
- No content-flag kind for figure explanations yet; it needs a migration, so it's a follow-up.

## 8. Left to the builder
- Prompt wording within the rules above.
- How the Paper step lays out the figures and the passage, including inside the side pane.
- Whether the HTML cache lives in `lesson-figures.ts` or next to the arXiv download helpers.

## 9. Verification
- **Unit tests:**
  - `extractArxivFigures` on a saved fixture of `1706.03762v7` HTML: Figures 1–5 (F1 with one image, F2 with two panels, Figures 3–5 in the appendix), with section titles and occurrences, labels and captions, and tables excluded;
  - `src` safety: other hosts, `..` and absolute paths rejected;
  - `figuresForSection`: placed figures, figures referenced as "Figure N", merged units, repeated titles and the 4-figure cap;
  - the 20 s deadline, and the gate's `GATE_BUSY`, falling back to caption only, using an injected downloader;
  - a provider 400 triggering one image-free retry;
  - response validation: unknown id, duplicate, bad quote;
  - the schema still reading older lessons.
- **Manual check,** with the in-app browser, the disposable database and live Gemini (owner present):
  - generate fresh unit lessons for "3 Model Architecture" (Figure 1) and "3.2.2 Multi-Head Attention" (Figure 2) in Attention Is All You Need;
  - confirm each figure renders with its caption and a grounded explanation;
  - confirm a forced image failure degrades to the caption;
  - confirm one AI call was used;
  - check at 375px.
- **AI quality,** recorded separately: are the explanations accurate to the images and grounded in the paper?

## Implementation notes (T0089)

What the build settled, where it differs from or adds to the design above:

- **Budget.** Collecting figures has 20 s, not 30 s, so collection, the first call and a repair (20 + 45 + 45 s) stay under the route's 120 s.
- **Image types.** Checked by magic bytes only, not by the response header: the arXiv downloader returns bytes only, and the bytes are the stronger check.
- **Alt text.** A multi-panel figure's images get "label, panel N of M" before the caption, so each panel has a distinct name.
- **Dark mode.** Figures sit on a light image plate in the dark theme, so transparent PNGs stay readable.
- **Image markers.** Each figure line in the request is marked `(image attached)` or `(no image attached: write no note for it)`, inside `Figures begin:` … `Figures end.`; attempts without images also say to return `figureNotes` as an empty array. The prompt writes notes only for figures marked `(image attached)`, with the bracketed id as `figureId`.
- **Mentions.** "Figure N" also matches "Fig. N", "Figs. N", "Figures N" (the first number of a list) and a trailing panel letter; a label without a number is never matched by mention.
- **Stricter parse.** New lessons are parsed with the generated unit-lesson schema, stricter than the wider schema that still reads saved lessons.

# Known Issues and Follow-ups

Last updated: 2026-11-18 (America/Los_Angeles).

## Observed implementation issues

No application defect remains from T0001 verification. Development-tooling audit/support findings are recorded in F008 below; passing application checks do not resolve those findings.

## Deferred decisions

| ID | Decision / follow-up | Owning ticket | Current state |
| --- | --- | --- | --- |
| F001 | Choose compatible runtime and dependency versions and actual setup/check commands | T0001 | Resolved on implementation branch: Node 24/npm 11; exact versions in package.json/lockfile; install, lint, types, dev, and build verified |
| F002 | Select PDF extraction library and execution placement; document text-PDF limitations | T0003 | Resolved on T0003 branch; PDF.js runs locally in the browser and the OCR limitation is documented and verified |
| F003 | Select one public/open sample paper, record provenance/reuse terms, and commit fixture | T0003 | Resolved on T0003 branch; PLOS article provenance, CC BY terms, checksum, and fixture are recorded |
| F004 | Choose server-side model configuration and bounded internal provider verification | T0005 | Resolved and merged to main: Gemini API key from server environment, `gemini-3.1-flash-lite` default, development-only fixed generateContent request with an eight-token cap, 15-second timeout, and no retries |
| F005 | Specify question-quality acceptance standard before collecting the 25 samples | T0006 | Resolved in the T0006 handoff and recorded in the T0006 educational quality gate in docs/verification/T0006.md |
| F006 | Define persistence access boundary without introducing authentication or publicly exposing attempts | T0011/T0012 | Resolved on `codex/t0012-save-attempts`: browser-profile capability cookie, hashed owner key, server-side owner filtering, RLS enabled, and table grants limited to `service_role`; see T0012 verification record |
| F007 | Define repeated-attempt counting and score normalization for basic results | T0013 | Resolved and merged to `main` in `ccc2d0c`: each submission counts once; scores normalize to percentages; latest dated concept classification wins |
| F009 | Retest the native PDF chooser in the user's regular browser after the T0003 compatibility adjustment | T0003 | Accepted with follow-up; user retest pending |
| F010 | Complete T0010's section-to-section and final-section browser checks, plus a controlled AI retry | T0010 | Accepted with follow-up; a selected Introduction guide generated and displayed; remaining flow checks are pending |
| F011 | Review the newly reported Wrangler/Miniflare/Sharp security advisory under a scoped dependency update | Future tooling ticket | Open; T0017 production-only npm audit reports three high findings in the existing deployment toolchain |
| F012 | Let account owners delete saved papers, generated guide/question versions, drafts, and stored original PDFs (T0023 deletion covers attempts only) | T0079 | Fixed by T0079 (merged and deployed 2026-11-16, `c7fa9c4`). Account deletion is still not self-service |
| F013 | PDF fallback sectioning finds few headings in some older arXiv PDFs (hep-th/9711200: 2 sections for 54k characters, most text labelled "Abstract") | Future extraction ticket | Open; existing `splitIntoSections` behavior, observed live during T0025 verification |
| F014 | Build warning "Package pdfjs-dist can't be external" from browser-only worker URLs once `serverExternalPackages` includes pdfjs-dist | T0025 / hosting check | Open, believed harmless: the server bundle never runs those browser branches; confirm by viewing a PDF in a deployed preview |
| F015 | Library cards show the stored filename, not the arXiv title; the library summary API has no title field | Future UX/API ticket | Open; found in the Laws of UX refinement (current-paper heading now uses the title) |
| F016 | The FEEDBACK → REVIEW step needs an extra click with little new content; consider merging stages in `learning-flow.ts` | Future learning-flow ticket | Open; flow logic left unchanged by the UX refinement |
| F017 | `/data-handling` has no site header or navigation, unlike other pages | Future UX ticket | Open; found in the Laws of UX refinement |
| F018 | "Recent papers" sorts only the loaded library pages by `updatedAt`; `/api/papers` pages are ordered by ID, so a recently used paper beyond the first 20 appears only after **Load more** | Future API ticket (order pages by `updated_at`) | Open; dashboard redesign |
| F019 | The library summary has no title or arXiv metadata, so the sidebar splits titles out of stored "Title — arXiv-ID" filenames (`paperDisplayName`), and abstract/authors appear only for the open paper | Future API ticket | Open; supersedes the display part of F015 |
| F020 | Generated beginner MCQs put the correct option first in every live sample (12 of 12), so a learner could guess by position | T0026 | Resolved in T0026: `shuffleLessonChoices()` reorders options after validation, seeded by lesson text; the two checks never share a correct position. Lessons saved under `guide-2-beginner` (verification only) keep their original order |
| F021 | Some generated distractors are implausible (e.g. "Computers completely run out of electricity") and some term examples restate paper results; the validator cannot detect either | Future AI-quality ticket | Open; T0026 prompt-only safeguard |
| F022 | A previous guide-generation error ("Gemini is temporarily unavailable…") stays visible after switching to another saved guide version | Future UX ticket | Open; observed during T0026 verification |
| F023 | The guide button still reads "Prepare reading guide" / "Preparing guide…" although it now creates a beginner lesson | Future copy cleanup | Resolved by the learning page redesign ("Prepare lesson"); see `docs/verification/Learning_UI_Redesign.md` |
| F024 | Reader answers sometimes put general knowledge in the unlabeled answer text (2 of 6 live samples), and `notInSection` is sometimes true when the section partly answers | Future AI-quality ticket | Open; T0027 |
| F025 | `/api/ask` has no automated route or retry tests; the route buffers the body before the 8 KB check when content-length is absent | Future test ticket | Open; T0027 |
| F026 | The reader-question box and follow-up duplicate their textarea/error/Ask markup, and each instance reads `/api/usage` separately | Future cleanup | Open; T0027 |
| F027 | Progress for one paper is limited to 2 MB; 20 maximum-size questions per section is about 120 KB, so about 17 fully loaded sections would hit the save limit | Future persistence ticket | Open; T0027 |
| F028 | The reader question and context label are not wrapped in begin/end delimiters in the Gemini prompt (`src/lib/gemini.ts`, the `answerReaderQuestion` prompt build). This is a prompt-injection surface limited to the asker's own answer; quotes are still verified against the real section | Future security hardening | Open; T0027 |
| F029 | Two 30 s Gemini attempts can reach the route's 60 s maxDuration (`src/app/api/ask/route.ts`, `src/lib/gemini.ts`). Today only invalid-response errors are retried, so a timeout isn't retried | Future reliability | Open; T0027 |
| F030 | A model quote over 400 characters fails the whole answer instead of being dropped (`src/lib/reader-questions.ts`, the evidence schema) | Future AI-quality ticket | Open; T0027 |
| F031 | If the divider unmounts mid-drag, the width it reached isn't saved until the next commit (key press, double-click or completed drag); a click with no movement can shift the divider by the grab offset (`src/components/split-reader.tsx`) | Future UX polish | Open; T0027 |
| F032 | **"Before you read" always fails on PDF-extracted text** (production, 2026-11-16). `quoteInTexts` (`src/lib/paper-orientation.ts:80-86`) only applies NFKC and collapses whitespace. PDF text keeps line-end hyphens (`mo-\nments`) and spaces from pdf.js text runs before punctuation (`Adam ,`), so a correctly copied quote is rejected and the route returns 502 `GEMINI_INVALID_RESPONSE` after spending the request. Reproduced 3/3 locally on arXiv `1412.6980` (PDF fallback) with the production excerpt. JSON and Zod pass; only the quote check fails. Each artefact fails the match on its own. The T0009 guide matcher (`src/lib/guides.ts:54-87`: join wrapped hyphens, lowercase, punctuation to spaces) accepts the same quote and still rejects a made-up one. The arXiv HTML import of `1706.03762` has no such artefacts. Reader answers, beginner lessons, synthesis and question generation use the same weak normalization, so they are probably exposed on PDF text too (not tested) | T0082 | Fixed by T0082 (`1238cad`) and deployed on 2026-11-16 (`d325aaa`); the production orientation and a PDF-text lesson both passed. See `docs/verification/Milestone_15_Integration.md`, "Production deployment" |
| F033 | A PDF upload racing a paper deletion from another tab can leave an orphaned `paper-originals` object: the other tab already holds a signed upload URL, the paper is deleted, then the upload lands; `/pdf/complete` and a new delete both 404 at the lookup. Related, pre-existing: `paper-upload.tsx` ignores the `{ error }` from `uploadToSignedUrl`, so a re-added paper could silently adopt the orphan | Future reliability | Open; T0079 review. The deleting tab is protected because `busy` includes `pdfSaving` |
| F034 | If the attempts or workspace delete fails after the stored PDF was removed, the kept row still has `pdf_path`, so the paper shows `hasPdf` and its PDF fails to open until the delete is retried (`src/lib/paper-deletion.ts`) | Future polish | Open; T0079 review. Retrying the delete completes it |
| F035 | `question_attempts` has no foreign key or existence check, so an attempt graded in another tab after its paper was deleted is saved as an orphan and the paper reappears in Results | Future data-integrity ticket | Open; T0079 review. The deleting tab is protected because `busy` covers grading and saving |
| F036 | Paper deletion removes only account-owned attempts; unclaimed legacy browser-profile attempts for that paper (`owner_user_id` null) remain and would reappear in Results if claimed later | Owner decision | Open; T0079 review |
| F037 | **Owner direction (2026-11-17, T0042 review): guides and paper data are shared; personalized questions belong to the user.** For one arXiv version, the paper data, section guides and beginner lessons should be generated once and shared by every account that has that version. Generated questions, answers, grades, attempts, notes and progress stay private to each account. Today `paper_generation_versions` stores guides and questions per account (`user_id` + workspace), so this changes the learning-flow storage. Shared guides must contain no account data and must be keyed by paper version, section and prompt/model version. Uploaded PDFs stay private (plan §5.7), so their guides stay private too | Plan T0058 (learning-flow bridge) or a new ticket | Open; not in Milestone 16 Phase 1. T0042's shared tables already follow this split |
| F038 | LaTeX e-print storage is undecided. `source_files.kind` allows `eprint`, but the `paper-sources` bucket accepts only PDF and HTML, so no e-print can be stored yet. arXiv's terms caution against storing e-prints on your own servers unless the license allows it. The plan uses e-prints only as an optional Phase 4 fallback for equations when HTML is missing | Plan Phase 4 equation fallback | Deferred by the owner on 2026-11-17; keep the schema as is and decide when that ticket is written |
| F039 | An ingestion `retry` always uses an attempt, including one that waits for a Retry-After or quota reset (`fail_ingestion_step` in `20261117130000_ingestion_jobs.sql`). A step that waits on the Gemini embedding quota (plan §5.4 `embed`: "`next_attempt_at` = reset time") could reach 5 attempts and go dead while nothing is wrong with the paper. A non-counting `defer` outcome would fix it | T0048 (embeddings), or T0044 if arXiv 429s prove common | Open; T0043. Today's 429 path counts attempts and backs off at least as long as the header asks |
| F040 | Old jobs are never pruned. Plan §9.4 prunes succeeded jobs after 30 days and keeps dead jobs 90 days; T0043 adds no pruning (the attempt-retention migration's `pg_cron` pattern would fit) | A maintenance ticket before multi-user use | Open; T0043 |
| F041 | The run route's signature is an HMAC of the job ID only (plan §5.4), so a captured signature can re-kick that job indefinitely. Impact is low: a kick only starts a claim, which the lease and due time gate, and the HMAC secret stays server-side. Add an expiry to the signed payload if the route ever does more than kick | T0070 (security review) | Open; T0043 |
| F042 | Per-version license and withdrawal state are read from the version-exact abstract page (`export.arxiv.org/abs/<id>vN`), because the Atom export API carries no license (observed live on 2026-11-18). This depends on arXiv's page markup (`og:url`, `.full-text`, `.abs-license`): a changed page makes `resolve` retry until dead (version mismatch) or store `license_url = null` (no link found), and the stored metadata is then immutable. OAI-PMH `arXivRaw` has a license, but only one per record, not per version | T0045 (delivery depends on the license) or T0054 (monitoring) | Open; T0044. Null is treated as the most restrictive license. T0045 delivers null and unrecognized license URLs in `arxiv` mode |
| F043 | A submission creates the shared `papers` row before arXiv confirms the ID, so a well-formed but nonexistent ID (for example `2612.99999`) leaves a `papers` row with no versions and a failed job. No user data is in it | The pruning ticket for F040 | Open; T0044 |
| F044 | Merge window: an account that attaches to a "latest" job after that job's `resolve` step copied its waiting accounts to the surviving `vN` job, but before it completed, is not attached to the survivor. Its status poll still adds the version to its library and reports readable/askable from the version, but `GET /api/research/papers/{pvId}` shows `job: null` for it | Future reliability | Open; T0044. Low impact for a single-user product |
| F045 | The per-account limit (20 new ingestion requests per rolling day, `MAX_INGESTION_REQUESTS_PER_DAY`) is a soft check that is not atomic with the enqueue, and it counts request rows, including the rows a merge copies | T0070 (security review) | Open; T0044 |
| F046 | **Revisit NC licenses before the product charges money.** G1 serves stored copies of CC BY-NC, BY-NC-SA and BY-NC-ND versions through signed URLs (`STORED_DELIVERY_LICENSES` in `src/lib/research/pdf-delivery.ts`). That is acceptable only while the product is non-commercial, which is the owner's G2/G3 condition. Before any payment feature, decide whether NC versions move to `arxiv` delivery | Owner decision before any payments ticket | Open; T0045 |
| F047 | Orphaned storage objects are possible. An upload that succeeds just before a crash, with no later rerun, leaves an object with no row. So does a rerun after a lost lease that downloads different bytes (arXiv regenerated the PDF): the first row wins (`on conflict do nothing`) and the second object is unreferenced. Objects are never deleted by T0045 | The maintenance ticket for F040 (§9.4: delete an object only when no `source_files` row references its hash) | Open; T0045. Low volume: one object per rare race |
| F048 | HTML "failed conversion" detection depends on arXiv's markup. A page is usable only with LaTeXML's generator comment or the `ltx_document` class (both observed live on 2026-11-18). A page containing "Conversion to HTML had a Fatal error" is treated as failed, but that phrase was not observed live. "HTML unavailable" is recorded only as a missing `html` row plus a log line, so the status route cannot show it | T0047 (HTML layer) or T0054 (monitoring) | Open; T0045 |
| F049 | `NOT_A_PDF` is final, as the plan specifies. If arXiv ever answers 200 with an HTML page for a PDF that is still being generated, the job fails and needs the planned retry route (`POST /api/research/ingestions/{id}/retry`). Not observed live | The ticket that adds the retry route | Open; T0045 |

These entries are reminders for existing ticket decisions, not authorization to implement them early.

## F011 — Deployment toolchain audit finding

- **Observed in:** T0017, `codex/t0017-email-password-auth`, on 2026-10-10.
- **Evidence:** `npm --cache=/tmp/t0017-npm-cache audit --omit=dev --json` reports three high findings through existing `wrangler@4.147.0` → `miniflare@5.20261001.0-alpha` → `sharp@0.35.4`. `npm ls` confirms the chain; the newly added `@supabase/ssr` is not in it. The audit reports `wrangler@4.149.0` as an available fix.
- **Impact:** Dependency audit is no longer clean under `--omit=dev`. Runtime exposure and compatibility of the suggested Wrangler update have not been assessed.
- **Follow-up:** Review the advisory and update the deployment toolchain in a separate scoped ticket with Cloudflare build and preview checks. T0017 does not change Wrangler.

## F010 — T0010 remaining browser checks

- **Observed in:** T0010, `codex/t0010-guided-reading-flow`.
- **Status:** Accepted with follow-up on 2026-10-05; manual verification pending.
- **Evidence:** The first in-app attempt could not open the file chooser. In a subsequent user session, the user selected a paper and reported that its Introduction guide failed validation. After the source-evidence normalization fix, retry generated and displayed a validated Introduction guide and moved the flow to **READING**; all 10 evidence excerpts matched the selected section under the updated comparison. Checkpoint completion, section advancement, final-section behavior, and controlled AI-failure recovery have not yet been observed.
- **Impact:** Guide use in T0010 is verified for one live section. Automated stage-transition and project checks pass, but section advancement, final-section behavior, controlled failure recovery, and guide educational quality still need manual review. T0009's other browser failure-retry checks remain pending.
- **Follow-up:** Complete the remaining T0010 checklist in the open browser or a regular browser, using the standard sample where possible, and record software behavior separately from AI educational quality. No additional code changes are implied by this follow-up.

## F008 — Development lint dependency audit and support notices

- **Observed in:** T0001, `codex/t0001-project-skeleton`.
- **Status:** Open; accepted as a nonblocking T0001 follow-up on 2026-10-04. Assign to a future scoped tooling ticket when planned.
- **Evidence:** After `npm ci`, `npm audit --json` reports five high-severity development findings originating in `braces` and propagated through the glob and Next.js lint chain. `npm audit --omit=dev --json` reports zero vulnerabilities.
- **Compatibility:** Next.js and its lint config are 16.3.8. ESLint 9.39.5 matches the React and JSX accessibility plugins' declared ESLint 9 peer ranges, but npm marks ESLint 9 unsupported. ESLint 10 was not forced over incompatible plugin peer ranges.
- **Available remediation:** The registry reports `braces` 3.0.3 as its latest version; the audit proposes downgrading the Next.js lint config to 14.2.35. Neither an incompatible downgrade nor a forced major lint upgrade was applied. No audit result is being reported as clean except the production-only result.
- **Impact:** The flagged chain is development tooling, not an implemented user-facing runtime feature. Lint, type checking, and build pass. This remains an explicit acceptance-review item.
- **Follow-up:** Recheck compatible patched lint dependencies and ESLint 10 support when available, under a scoped tooling ticket if needed.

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

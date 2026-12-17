# Milestone 17 end-to-end run (local edition)

- **When:** 2026-12-17, on `codex/t0144-setup-readme` (`1cc8d1e`).
- **Setup:** `npm run setup` on an empty `hugrpt` database container, `npm run dev`, the in-app browser at 1280×800. The owner's `.env.local` (Gemini key, and its own 40/day account limit) was used, which also showed that env vars still override the built-in defaults.

| Step | Result |
| --- | --- |
| Open `http://localhost:3017/` | Redirected to `/dashboard`; empty workspace, usage meter at the configured limit |
| Import arXiv `2106.09685` on the learning side | Saved to the library (34 units) |
| Start learning → *Prepare lesson* (unit "8 Conclusion and Future Work") | Lesson generated (background ideas with quick checks), saved; usage 40 → 39 |
| *Apply* → questions | Four questions generated |
| Answer one, *Submit and grade* | Graded 2/2 with feedback, "Feedback saved for this answer"; streak became 1 day; `question_attempts` has 1 row |
| PDF upload route (curl, an arXiv PDF from the data folder) | `POST /api/papers/<id>/pdf/upload` 200; `GET …/pdf` 200 `application/pdf`, `inline`, `private, no-store`, `nosniff`, bytes identical to the upload |
| Same upload with `Sec-Fetch-Site: cross-site` | 403 |
| `GET /api/papers` with `Host: evil.example` | 421 |
| Research workspace: add arXiv `2106.09685` | PDF shown at once from `/api/research/papers/<pvId>/pdf/file`; indexing finished in about 2 minutes (embedding budget waits) |
| Ask "What problem does this paper solve?" | Answer with page citations (p.1, p.2); "5 of 5 quotes found in the PDF" |
| Server log | Only the known pdfjs-dist bundling warning |

Earlier on the same day (T0141): two papers ingested in-process and a job interrupted by a server stop resumed after its lease expired. The fresh-clone run is in [`T0144.md`](T0144.md).

The built-in browser cannot pick local files, so choosing a PDF in the upload dialog (text extraction in the browser) was not clicked through; the upload and viewing routes were exercised directly, and T0137's tests cover them.

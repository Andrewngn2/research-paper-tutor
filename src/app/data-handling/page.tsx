import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Your data | HUGRPT",
  description: "Where HUGRPT keeps your papers, answers and progress, and what it sends to Google Gemini.",
};

/** T0143: what a local install keeps on this computer and what leaves it. */
export default function DataHandlingPage() {
  return (
    <main className="data-notice">
      <Link href="/dashboard">← Back to dashboard</Link>
      <h1>Where your data lives</h1>
      <p>HUGRPT runs on your own computer. Nothing is sent to the people who made it, and there is no account or sign-in.</p>
      <h2>Kept on this computer</h2>
      <p>Your papers&apos; extracted text and sections, generated guides and questions, your reading progress, drafts, answers, grades and feedback are stored in the app&apos;s built-in database. The database, original PDFs you choose to save, and the arXiv sources the research workspace downloads are all in the data folder (<code>DATA_DIR</code>, by default <code>data/</code> in the project folder). If you set <code>DATABASE_URL</code>, the database is on that PostgreSQL server instead. If a save fails, a recovery copy of unsaved progress stays in this browser&apos;s local storage until the save succeeds.</p>
      <h2>Sent over the internet</h2>
      <p><strong>Google Gemini.</strong> When you ask for a guide, questions, feedback or a research answer, the relevant paper text, and for feedback your answer, the question and its rubric, go from this computer to Google Gemini using your own <code>GEMINI_API_KEY</code>. Paper ingestion also sends paper text to Gemini to build search embeddings. Google&apos;s <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noopener noreferrer">Gemini API terms</a> say that on the free tier, requests and responses may be used to improve Google products and may be reviewed by people; paid use differs. Use material you are comfortable sending under the terms of your key.</p>
      <p><strong>arXiv.</strong> When you paste an arXiv link, the app downloads that paper&apos;s public metadata, PDF and HTML from arXiv.</p>
      <h2>Deleting data</h2>
      <p>Delete one paper from the dashboard: open it and choose <strong>Delete paper</strong>. That removes its text, lessons, questions, progress, drafts, folder placement, flags, saved attempts and stored PDF. Delete saved answers one at a time or all at once on the Results page. Attempts are never deleted automatically.</p>
      <p>To remove everything, stop the app and delete the data folder. If you use your own PostgreSQL server, also run <code>npm run db -- reset --yes</code>. Deleting data here does not remove anything Google has already processed.</p>
    </main>
  );
}

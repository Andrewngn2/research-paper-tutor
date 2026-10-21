import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Paper data handling | Research Paper Tutor",
  description: "How Research Paper Tutor handles PDFs, AI requests, answers, and saved attempts.",
};

export default function DataHandlingPage() {
  return (
    <main className="data-notice">
      <Link href="/dashboard">← Back to dashboard</Link>
      <h1>How your paper data is handled</h1>
      <p>This pilot accepts only papers already published and publicly available. Do not submit confidential, unpublished, or personal information in a paper or answer.</p>
      <h2>PDF and AI requests</h2>
      <p>The PDF stays in your browser. Its text is extracted there; the app does not upload or store the full PDF. When you ask for a guide or questions, the selected section text goes through this app&apos;s server to Google Gemini. When you ask for feedback, your answer, the question, rubric, and source section also go to Gemini.</p>
      <p>Google&apos;s <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noopener noreferrer">Gemini API terms</a> say unpaid requests and responses may be used to improve Google products and reviewed by people. Paid service terms differ. The pilot&apos;s Gemini project tier has not been verified for this notice, so use only public, published material. Deleting an attempt here does not remove data already processed by Google.</p>
      <h2>Saved learning attempts</h2>
      <p>After grading, the app saves your question, answer, grade and feedback, paper filename and text-derived paper ID, section reference, and timestamp in Supabase under your account. These attempts are available when you sign in on another device. The app does not save a full PDF or full extracted paper text in the attempts table.</p>
      <p>Saved attempts are removed automatically after 90 days, with cleanup running daily. You can delete an individual attempt or all your saved attempts at any time from the dashboard. Deletion removes the active attempt records; database backups may follow the provider&apos;s separate retention schedule.</p>
      <p>Selected PDFs, guides, questions, and unfinished answers in this browser disappear when you reload or leave the page. For other data questions or requests, reply to the invitation email you received for this pilot. Do not include paper text or passwords in that message.</p>
    </main>
  );
}

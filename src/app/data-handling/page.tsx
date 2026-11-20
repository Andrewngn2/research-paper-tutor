import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Paper data handling | HUGRPT",
  description: "How HUGRPT handles PDFs, arXiv imports, saved papers, AI requests, answers, and saved attempts.",
  alternates: { canonical: "/data-handling" },
};

export default function DataHandlingPage() {
  return (
    <main className="data-notice">
      <Link href="/dashboard">← Back to dashboard</Link>
      <h1>How your paper data is handled</h1>
      <p>This pilot accepts only papers already published and publicly available. Do not submit confidential, unpublished, or personal information in a paper or answer.</p>
      <h2>Getting a paper into the app</h2>
      <p>When you upload a PDF, its text is extracted in your browser. When you paste an arXiv link, this app&apos;s server downloads that paper&apos;s public metadata and text from arXiv. The original PDF is stored only if you choose <strong>Save the original PDF</strong>; it is then kept privately in Supabase Storage and can be opened only from your account.</p>
      <h2>Saved papers and learning materials</h2>
      <p>To let you reopen work on another device, the app saves to your account in Supabase: the paper&apos;s extracted text and sections, its title, filename and arXiv details, generated guides and question sets (including older versions), your reading position, and your unfinished answer drafts. If a save fails, a recovery copy of your unsaved progress is kept in this browser&apos;s local storage until the save succeeds.</p>
      <p>You can permanently delete a saved paper from the dashboard: open the paper and choose <strong>Delete paper</strong>. This removes the paper&apos;s text and sections, its generated lessons and question sets (including older versions), your progress and unfinished drafts, its folder placement, any flags you left on its content, your saved attempts for that paper, its stored original PDF, and this browser&apos;s recovery copy. It cannot be undone. If the stored PDF cannot be removed, nothing is deleted and you can try again. Saved papers are not removed by the 90-day attempt cleanup. Database backups may follow the provider&apos;s separate retention schedule.</p>
      <h2>AI requests</h2>
      <p>When you ask for a guide or questions, the selected section text goes through this app&apos;s server to Google Gemini. When you ask for feedback, your answer, the question, rubric, and source section also go to Gemini. Opening a saved guide or question set does not send another request.</p>
      <p>Google&apos;s <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noopener noreferrer">Gemini API terms</a> say unpaid requests and responses may be used to improve Google products and reviewed by people. Paid service terms differ. This pilot uses Gemini&apos;s unpaid (free) tier, so assume your selected section text and answers may be used by Google under those terms, and use only public, published material. Deleting data here does not remove data already processed by Google.</p>
      <h2>Saved learning attempts</h2>
      <p>After grading, the app saves your question, answer, grade and feedback, paper filename and text-derived paper ID, section reference, and timestamp in Supabase under your account. These attempts are available when you sign in on another device.</p>
      <p>Saved attempts are removed automatically after 90 days, with cleanup running daily. You can delete an individual attempt or all your saved attempts at any time from the dashboard. Deletion removes the active attempt records; database backups may follow the provider&apos;s separate retention schedule.</p>
      <h2>Requests</h2>
      <p>For other data questions, such as deleting your account, reply to the invitation email you received for this pilot. Do not include paper text or passwords in that message.</p>
    </main>
  );
}

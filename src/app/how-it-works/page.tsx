import type { Metadata } from "next";
import Link from "next/link";
import ContentPageLayout from "../../components/content-page-layout";
import { ACCESS_NOTE, contentPage, contentPageMetadata } from "../../lib/site";

const page = contentPage("/how-it-works");

export const metadata: Metadata = contentPageMetadata(page, "guided reading for research papers");

export default function HowItWorksPage() {
  return (
    <ContentPageLayout
      page={page}
      lede="HUGRPT is a reading companion for research papers, built for undergraduates. It doesn't summarize the paper so you can skip it. It keeps you reading the original one section at a time, and checks that you understood each part."
    >
      <h2>1. Bring a paper</h2>
      <p>
        Paste an arXiv link or ID, or upload a PDF. When you upload a PDF, its text is extracted in your browser. Use
        papers that are already published and publicly available. Read{" "}
        <Link href="/data-handling">how your paper data is handled</Link> for the details.
      </p>

      <h2>2. Choose what to read</h2>
      <p>
        HUGRPT splits the paper into sections and shows you an outline first. You can skip sections, include them
        again, or merge sections that were split badly. Back matter such as the references is skipped by default.
      </p>

      <h2>3. Get your bearings before you read</h2>
      <p>
        A short orientation tells you the paper&apos;s field, the question it asks (with a direct quote from the
        paper), three to five things worth knowing first, and how hard the paper is likely to be.
      </p>

      <h2>4. Read each section with a guide</h2>
      <p>
        Each section gets a short guide: its goal, its key ideas and the terms it uses. The original pages or text stay
        beside the guide, so you are always reading the source and not a rewrite of it.
      </p>

      <h2>5. Ask while you read</h2>
      <p>
        Highlight a passage and ask about it. The answer draws on that section and quotes it word for word. When
        you&apos;re reading original PDF pages, you can also draw a box around a figure and ask about it.
      </p>

      <h2>6. Answer in your own words</h2>
      <p>
        Each section comes with questions drawn from its text, and a hint when you need one. You write the answer, and
        HUGRPT grades it against a rubric. The feedback names what you got, what you missed and any misconceptions. If
        you think a grade is wrong, you can challenge it once. A challenge can keep or raise the score, but never lower
        it.
      </p>

      <h2>7. Pull the whole paper together</h2>
      <p>
        At the end, a four-part synthesis asks you to connect the paper as a whole. Days later, HUGRPT asks your weakest
        part again, so you can see what stuck. A summary page collects the key terms, your weak spots, your questions and
        your synthesis, ready to copy or print.
      </p>

      <h2>Why it works this way</h2>
      <ul>
        <li>
          <strong>Grounded in the paper.</strong> Guides, questions and grading come from the paper&apos;s own text, so
          you learn what this paper says, not general background.
        </li>
        <li>
          <strong>Writing, not rereading.</strong> Explaining an idea in your own words shows gaps that rereading hides.
          See <Link href="/how-to-read-a-research-paper">how to read a research paper</Link> for the method behind this.
        </li>
        <li>
          <strong>You stay in control.</strong> You choose the sections, write the answers and decide when to move on. If
          a term, question or piece of feedback looks wrong or confusing, you can flag it.
        </li>
      </ul>

      <h2>Questions</h2>
      <h3>Who is HUGRPT for?</h3>
      <p>
        Undergraduates reading their first research papers, and anyone reading a paper outside their own field.
      </p>
      <h3>Which papers work best?</h3>
      <p>
        arXiv papers, and PDFs with selectable text. Scanned PDFs without a text layer won&apos;t extract well.
      </p>
      <h3>Does it replace reading the paper?</h3>
      <p>
        No. HUGRPT is built to keep you reading the original. The guide helps you find your footing, and the questions
        check whether you followed it.
      </p>
      <h3>Can I use it now?</h3>
      <p>{ACCESS_NOTE} Your work is saved to your account, so you can pick up where you left off on another device.</p>
    </ContentPageLayout>
  );
}

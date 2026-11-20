import type { Metadata } from "next";
import Link from "next/link";
import ContentPageLayout from "../../components/content-page-layout";
import { contentPage, contentPageMetadata } from "../../lib/site";

const page = contentPage("/how-to-read-a-research-paper");

export const metadata: Metadata = contentPageMetadata(page, "a step-by-step guide");

export default function HowToReadAResearchPaperPage() {
  return (
    <ContentPageLayout
      page={page}
      lede="Don't read it front to back. Skim it first to see its shape, then read it again for the argument, and test yourself on what you read. Here is a method that works in most fields."
    >
      <p>
        Research papers are written by experts, for experts, and they pack months of work into a few pages. Feeling lost
        on your first paper is normal. It isn&apos;t a sign that you aren&apos;t ready. Reading papers is a skill, and
        like any skill it gets easier with a method and some practice.
      </p>

      <h2>Start by deciding why you&apos;re reading</h2>
      <p>
        Before you open the PDF, decide what you need from it. You might need the general idea for a class discussion,
        the method so you can use it, or every detail so you can critique or reproduce it. Your answer tells you how
        deep to go and when to stop. For most papers, the first pass below is enough.
      </p>

      <h2>Read it in three passes</h2>
      <p>
        A popular way to do this comes from S. Keshav&apos;s short note,{" "}
        <a href="https://web.stanford.edu/class/ee384m/Handouts/HowtoReadPaper.pdf" target="_blank" rel="noopener noreferrer">
          &ldquo;How to Read a Paper&rdquo;
        </a>
        . You read the paper up to three times, and each pass goes deeper than the one before.
      </p>

      <h3>Pass 1: Skim for the shape (5 to 10 minutes)</h3>
      <ul>
        <li>Read the title, the abstract and the introduction.</li>
        <li>Read the section and subsection headings, but not the text under them.</li>
        <li>Look at every figure and table, and read their captions.</li>
        <li>Read the conclusion.</li>
        <li>Glance at the references and notice any you recognize.</li>
      </ul>
      <p>
        Then write one or two sentences: what problem the paper tackles, what the authors did, and what they found. If
        you can&apos;t write them yet, note what is unclear. That note tells you what to look for on the next pass.
      </p>

      <h3>Pass 2: Follow the argument (about an hour)</h3>
      <ul>
        <li>Read the whole paper, but skip proofs and long derivations for now.</li>
        <li>Study the figures closely. Check what is on each axis, what is being compared, and how big the differences are.</li>
        <li>Mark every term you don&apos;t know. Look up only the ones that stop you from following the sentence.</li>
        <li>For each main claim, find the evidence the paper gives for it.</li>
        <li>Mark the references you might need to read next.</li>
      </ul>

      <h3>Pass 3: Rebuild it (only when you need depth)</h3>
      <p>
        Try to rebuild the paper&apos;s reasoning yourself. Ask what you would have done with the same problem, and
        notice where your choices differ from the authors&apos;. This pass brings out hidden assumptions and weak
        spots. Save it for papers you will present, build on, or review.
      </p>

      <h2>What each section of a paper is for</h2>
      <ul>
        <li><strong>Abstract:</strong> the whole paper in one paragraph. Read it first, then reread it at the end.</li>
        <li><strong>Introduction:</strong> the problem, why it matters, and what the paper claims to contribute. The contributions are often listed near the end of the introduction, and they make a good checklist for the rest of your reading.</li>
        <li><strong>Related work:</strong> where the paper fits among earlier work. Skim it unless the field is new to you.</li>
        <li><strong>Methods:</strong> what the authors did. Get the main idea first, then the details.</li>
        <li><strong>Results:</strong> the evidence. Check whether it actually supports the contributions claimed in the introduction.</li>
        <li><strong>Discussion and limitations:</strong> what the results mean and where they don&apos;t hold. This is often the most honest part of the paper.</li>
        <li><strong>Conclusion:</strong> the takeaway. Compare it with the summary you wrote after the first pass.</li>
      </ul>

      <h2>Getting past jargon and math</h2>
      <ul>
        <li>Keep a running glossary, and write each definition in your own words.</li>
        <li>Look up a term only when it stops you from following the sentence. Many terms become clear from context.</li>
        <li>For an equation, ask three questions before you look at the symbols. What goes in? What comes out? What is it for?</li>
        <li>If more than a handful of terms are new, read a textbook chapter, lecture notes, or a survey paper on the topic first.</li>
        <li>Don&apos;t let one paragraph stop you. Mark it and move on, because a later section often explains it.</li>
      </ul>

      <h2>Check that you actually understood it</h2>
      <p>
        Feeling that you understood a paper isn&apos;t the same as understanding it. To test yourself, close the paper
        and answer these questions in writing:
      </p>
      <ol>
        <li>What problem does the paper solve, and why does it matter?</li>
        <li>What is the main idea of the method, in plain words?</li>
        <li>What evidence supports the main claim?</li>
        <li>What is one limitation, or one case where the method might not work?</li>
        <li>How does the paper connect to something you already know?</li>
      </ol>
      <p>
        Writing beats thinking the answer, because gaps show up as soon as you try to put an idea into words. Learning
        research keeps finding that recalling material, as you do when you answer questions, helps you remember it
        better than rereading does.
      </p>

      <h2>Common mistakes</h2>
      <ul>
        <li>Reading every word in order on the first pass.</li>
        <li>Getting stuck on the first unfamiliar term.</li>
        <li>Skipping the figures, which often explain the paper faster than the text.</li>
        <li>Accepting the abstract&apos;s claims without checking the results.</li>
        <li>Highlighting instead of writing. Highlighting feels productive, but it doesn&apos;t test what you know.</li>
      </ul>

      <h2>How long should it take?</h2>
      <p>
        Plan on about 10 minutes for the first pass. For a typical 10-page conference paper, the second pass takes an
        hour or two, and longer for a journal article. A third pass can take several hours. Each paper in the same
        field goes faster than the last, because the vocabulary and methods repeat.
      </p>
      <p>
        Reading a paper from arXiv? See <Link href="/how-to-understand-an-arxiv-paper">how to understand an arXiv paper</Link> for
        tips on versions, formats and finding background.
      </p>
    </ContentPageLayout>
  );
}

"use client";

import { useEffect, useId, useState } from "react";
import { describeAiCallEstimate, estimateAiCalls } from "../lib/ai-usage-estimate";
import { approximateLength, badSplitMessage, canMergeIntoPrevious, type BadSplitWarning, type OutlineEntry } from "../lib/section-outline";
import { MAX_SELECTED_SECTION_LENGTH } from "../lib/questions";
import hx from "./harness/harness.module.css";
import { ToolRow } from "./harness/turns";
import styles from "./section-outline.module.css";
import { fetchDailyUsage } from "./usage-meter";

type Props = {
  entries: OutlineEntry[];
  warning: BadSplitWarning | null;
  /** PDF uploads get a suggestion to import the arXiv link, which usually splits more cleanly. */
  isPdfUpload: boolean;
  /** False before the first lesson: the button then starts learning instead of closing the outline. */
  reviewed: boolean;
  disabled: boolean;
  onSkip: (entryId: string, skip: boolean) => void;
  onMerge: (entryId: string) => void;
  onUnmerge: (entryId: string) => void;
  onDone: () => void;
  onImportArxiv: () => void;
};

function formatLength(content: string): string {
  const { words, minutes } = approximateLength(content);
  return `~${words.toLocaleString("en-US")} words, ${minutes} min`;
}

/** The account's daily AI limit from `GET /api/usage`, or null while loading or when it cannot be read. */
function useAccountDailyLimit(): number | null {
  const [dailyLimit, setDailyLimit] = useState<number | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetchDailyUsage(controller.signal)
      .then((result) => { if (!controller.signal.aborted && result.status === "ready") setDailyLimit(result.usage.limit); })
      .catch(() => { /* The days figure stays hidden; the call estimate still shows. */ });
    return () => controller.abort();
  }, []);
  return dailyLimit;
}

/** The section outline shown before the first lesson, and again from the toolbar: skip, include, merge and unmerge. */
export default function SectionOutline({ entries, warning, isPdfUpload, reviewed, disabled, onSkip, onMerge, onUnmerge, onDone, onImportArxiv }: Props) {
  const id = useId();
  const included = entries.filter(({ skipped }) => !skipped);
  const includedWords = included.reduce((sum, { section }) => sum + approximateLength(section.content).words, 0);
  const dailyLimit = useAccountDailyLimit();
  const estimate = estimateAiCalls(included.map(({ section }) => section));

  return <section className={styles.outline} aria-labelledby={`${id}-heading`}>
    <ToolRow state="done" name="Read paper" arg={`${entries.length} ${entries.length === 1 ? "section" : "sections"}`} result={`${included.length} selected to learn, about ${includedWords.toLocaleString("en-US")} words`} />
    <header className={styles.header}>
      <h2 id={`${id}-heading`}>{reviewed ? "Edit the plan" : "Here’s the plan. Untick anything you want to skip."}</h2>
      <p>Skipped sections are left out of lessons and progress. The title page, references, acknowledgments and appendices start skipped.</p>
    </header>

    {warning && <div className={styles.warning} role="status">
      <p><strong>The sections may not have been detected well.</strong> {badSplitMessage(warning)} You can still learn from it, or merge and skip sections below.</p>
      {isPdfUpload && <p>If this paper is on arXiv, importing its arXiv link usually gives cleaner sections. <button type="button" className={styles.linkButton} onClick={onImportArxiv}>Import an arXiv link instead</button></p>}
    </div>}

    <ol className={styles.list}>
      {entries.map((entry, index) => {
        const { section } = entry;
        const lastIncluded = !entry.skipped && included.length <= 1;
        const mergeable = index > 0 && canMergeIntoPrevious(entries, index);
        const notes = [formatLength(section.content), entry.merged ? `merged from ${entry.memberIds.length} sections` : null, section.content.length > MAX_SELECTED_SECTION_LENGTH ? "too long for a lesson" : null].filter(Boolean).join(", ");
        return <li key={section.id} className={styles.row} data-skipped={entry.skipped || undefined}>
          <label className={styles.pick} title={lastIncluded ? "At least one section must stay included" : undefined}>
            <input type="checkbox" checked={!entry.skipped} disabled={disabled || lastIncluded} onChange={(event) => onSkip(section.id, !event.currentTarget.checked)} />
            <span className={styles.title}>{section.title}</span>
          </label>
          <span className={styles.meta}>{notes}</span>
          <span className={styles.rowActions}>
            {entry.merged && <button type="button" className={hx.link} disabled={disabled} aria-label={`Unmerge ${section.title}`} onClick={() => onUnmerge(section.id)}>Unmerge</button>}
            {mergeable && <button type="button" className={hx.link} disabled={disabled} aria-label={`Merge ${section.title} into ${entries[index - 1].section.title}`} onClick={() => onMerge(section.id)}>Merge up</button>}
          </span>
        </li>;
      })}
    </ol>

    <footer className={styles.footer}>
      <button type="button" className={hx.next} disabled={disabled || included.length === 0} onClick={onDone}>{reviewed ? "Done" : "Start learning"}</button>
      {estimate.sections > 0 && <p className={styles.estimate} aria-live="polite">{describeAiCallEstimate(estimate, dailyLimit)} Retries, regrading and your own questions can add more.</p>}
    </footer>
  </section>;
}

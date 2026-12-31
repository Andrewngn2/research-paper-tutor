"use client";

import { useEffect, useId, useState } from "react";
import { describeAiCallEstimate, estimateAiCalls } from "../lib/ai-usage-estimate";
import { approximateLength, badSplitMessage, canMergeIntoPrevious, type BadSplitWarning, type OutlineEntry } from "../lib/section-outline";
import { MAX_SELECTED_SECTION_LENGTH } from "../lib/questions";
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
  return `~${words.toLocaleString("en-US")} words · ${minutes} min read`;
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

  const doneButton = <button type="button" className={styles.done} disabled={disabled || included.length === 0} onClick={onDone}>{reviewed ? "Done" : "Start learning"}</button>;

  return <section className={styles.outline} aria-labelledby={`${id}-heading`}>
    <header className={styles.header}>
      <div className={styles.headingRow}>
        <h3 id={`${id}-heading`}>Paper outline</h3>
        {/* Also here, so the defaults can be accepted without scrolling past every section. */}
        {doneButton}
      </div>
      <p>Choose the sections you want to learn. Skipped sections are left out of lessons, navigation and progress. The title page, references, acknowledgments and appendices start skipped.</p>
    </header>

    {warning && <div className={styles.warning} role="status">
      <p><strong>The sections may not have been detected well.</strong> {badSplitMessage(warning)} You can still learn from it, or merge and skip sections below.</p>
      {isPdfUpload && <p>If this paper is on arXiv, importing its arXiv link usually gives cleaner sections. <button type="button" className={styles.linkButton} onClick={onImportArxiv}>Import an arXiv link instead</button></p>}
    </div>}

    <ol className={styles.list}>
      {entries.map((entry, index) => {
        const { section } = entry;
        const lastIncluded = !entry.skipped && included.length <= 1;
        return <li key={section.id} className={styles.row} data-skipped={entry.skipped || undefined}>
          <div className={styles.rowText}>
            <span className={styles.title}>{section.title}</span>
            <span className={styles.meta}>
              {formatLength(section.content)}
              {entry.merged && <> · merged from {entry.memberIds.length} sections</>}
              {section.content.length > MAX_SELECTED_SECTION_LENGTH && <> · too long for a lesson</>}
              {entry.skipped && <> · <strong>Skipped</strong></>}
            </span>
          </div>
          <div className={styles.actions}>
            {entry.merged && <button type="button" className={styles.action} disabled={disabled} aria-label={`Unmerge ${section.title}`} onClick={() => onUnmerge(section.id)}>Unmerge</button>}
            {index > 0 && <button type="button" className={styles.action} disabled={disabled || !canMergeIntoPrevious(entries, index)} aria-label={`Merge ${section.title} into ${entries[index - 1].section.title}`} title={canMergeIntoPrevious(entries, index) ? undefined : "Include both sections to merge them"} onClick={() => onMerge(section.id)}>Merge into previous</button>}
            <button type="button" className={styles.action} disabled={disabled || lastIncluded} aria-label={`${entry.skipped ? "Include" : "Skip"} ${section.title}`} title={lastIncluded ? "At least one section must stay included" : undefined} onClick={() => onSkip(section.id, !entry.skipped)}>{entry.skipped ? "Include" : "Skip"}</button>
          </div>
        </li>;
      })}
    </ol>

    {estimate.sections > 0 && <p className={styles.estimate} aria-live="polite">
      <strong>Estimated AI use (approximate):</strong> {describeAiCallEstimate(estimate, dailyLimit)} Retries, regrading and reader questions can add more; saved lessons cost nothing to reopen.
    </p>}

    <footer className={styles.footer}>
      <p className={styles.summary}>{included.length} of {entries.length} section{entries.length === 1 ? "" : "s"} included · ~{includedWords.toLocaleString("en-US")} words</p>
      {doneButton}
    </footer>
  </section>;
}

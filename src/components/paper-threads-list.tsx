"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatRelativeTime } from "../lib/paper-display";
import { PaperThreadsSchema, THREAD_GROUP_PREVIEW, lessonQuestionHref, researchChatHref, type PaperThreads } from "../lib/paper-threads";
import styles from "./paper-upload.module.css";

type Props = { paperId: string; paperTitle: string; id: string; cached: PaperThreads | null; onLoaded: (paperId: string, threads: PaperThreads) => void };

/** The conversations about one paper: its research chats and lesson questions, fetched fresh every time it opens. */
export default function PaperThreadsList({ paperId, paperTitle, id, cached, onLoaded }: Props) {
  const [threads, setThreads] = useState<PaperThreads | null>(cached);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [showAllChats, setShowAllChats] = useState(false);
  const [showAllQuestions, setShowAllQuestions] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Each run aborts the previous request on cleanup, so a stale answer never replaces a newer one.
  useEffect(() => {
    const request = new AbortController();
    fetch(`/api/papers/${encodeURIComponent(paperId)}/threads`, { cache: "no-store", signal: request.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("threads request failed");
        return PaperThreadsSchema.parse(await response.json());
      })
      .then((parsed) => {
        if (request.signal.aborted) return;
        setThreads(parsed);
        onLoaded(paperId, parsed);
        setFailed(false);
        setLoading(false);
      })
      .catch(() => {
        if (request.signal.aborted) return;
        setFailed(true);
        setLoading(false);
      });
    return () => request.abort();
  }, [paperId, attempt, onLoaded]);

  function retry() {
    setLoading(true);
    setFailed(false);
    setAttempt((count) => count + 1);
  }

  const research = threads?.research;
  const chats = research?.chats ?? [];
  const questions = threads?.lessonQuestions ?? [];

  return (
    <div id={id} className={styles.threads} aria-label={`Conversations about ${paperTitle}`} role="group">
      {loading && !threads && <p className={`${styles.threadNote} ${styles.working}`} role="status">Loading…</p>}
      {failed && (
        <p className={styles.threadNote} role="alert">
          Couldn&apos;t load conversations <button type="button" className={styles.textButton} onClick={retry}>Retry</button>
        </p>
      )}
      {threads && chats.length === 0 && questions.length === 0 && !failed && <p className={styles.threadNote}>No conversations yet.</p>}
      {research && chats.length > 0 && (
        <div className={styles.threadGroup}>
          <p className={styles.threadHeading}>Chats</p>
          <ul>
            {(showAllChats ? chats : chats.slice(0, THREAD_GROUP_PREVIEW)).map((chat) => (
              <li key={chat.conversationId}>
                <Link href={researchChatHref(research.paperVersionId, chat.conversationId)} className={styles.threadLink}>
                  <span className={styles.threadText}>{chat.label}</span>
                  <span className={styles.treeMeta}>{formatRelativeTime(chat.updatedAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
          {!showAllChats && chats.length > THREAD_GROUP_PREVIEW && (
            <button type="button" className={styles.threadMore} onClick={() => setShowAllChats(true)}>Show all ({chats.length})</button>
          )}
        </div>
      )}
      {questions.length > 0 && (
        <div className={styles.threadGroup}>
          <p className={styles.threadHeading}>Lesson questions</p>
          <ul>
            {(showAllQuestions ? questions : questions.slice(0, THREAD_GROUP_PREVIEW)).map((item) => (
              <li key={`${item.sectionId}:${item.questionId}`}>
                {item.linkable ? (
                  <Link href={lessonQuestionHref(paperId, item.sectionId, item.questionId)} className={styles.threadLink}>
                    <span className={styles.threadQuestion}>{item.question}</span>
                    <span className={styles.treeMeta}>{item.sectionTitle}</span>
                  </Link>
                ) : (
                  <div className={styles.threadLink} data-static>
                    <span className={styles.threadQuestion}>{item.question}</span>
                    <span className={styles.treeMeta}>{item.sectionTitle} · section hidden in your outline</span>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {!showAllQuestions && questions.length > THREAD_GROUP_PREVIEW && (
            <button type="button" className={styles.threadMore} onClick={() => setShowAllQuestions(true)}>Show all ({questions.length})</button>
          )}
        </div>
      )}
    </div>
  );
}

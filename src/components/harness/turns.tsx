import type { ReactNode } from "react";
import styles from "./harness.module.css";

export type ToolState = "running" | "done" | "failed" | "stopped";

/**
 * One thing the app did, as an agent shows its tool calls: `● Grade answer  question 2`, then `⎿ 4 of 5`.
 * `more` tucks the full record under a disclosure; `children` sit under the result (a Stop or Retry button).
 */
export function ToolRow({ state, name, arg, result, more, children }: {
  state: ToolState; name: string; arg?: ReactNode; result?: ReactNode; more?: { label: string; body: ReactNode }; children?: ReactNode;
}) {
  return <div className={styles.tool} data-state={state}>
    <span className={styles.dot} aria-hidden="true" />
    <div className={styles.toolHead}><span className={styles.toolName}>{name}</span>{arg && <span className={styles.toolArg}>{arg}</span>}</div>
    {result && <div className={styles.toolResult}><span>{result}</span></div>}
    {more && <details className={styles.toolMore}><summary>{more.label}</summary><div className={styles.toolMoreBody}>{more.body}</div></details>}
    {children && <div className={styles.toolBody}>{children}</div>}
  </div>;
}

/** What the learner said, on the right: a question, an answer, or the step they asked for. */
export function UserTurn({ children, quote, note, actions, turn }: { children: ReactNode; quote?: string | null; note?: string | null; actions?: ReactNode; turn?: string }) {
  return <div className={styles.userTurn} data-turn={turn}>
    {note && <p className={styles.userNote}>{note}</p>}
    {quote && <blockquote className={styles.userQuote}>{quote}</blockquote>}
    <p className={styles.bubble}><span className={styles.visuallyHidden}>You: </span>{children}</p>
    {actions && <div className={styles.userActions}>{actions}</div>}
  </div>;
}

import type { ReactNode } from "react";
import hx from "./harness.module.css";

export type Stat = { label: string; value: ReactNode; note?: string };

/** A short table of numbers, printed like a command's output. */
export default function StatList({ stats }: { stats: readonly Stat[] }) {
  return <dl className={hx.stats}>
    {stats.map(({ label, value, note }) => <div key={label}><dt>{label}</dt><dd>{value}</dd>{note && <dd>{note}</dd>}</div>)}
  </dl>;
}

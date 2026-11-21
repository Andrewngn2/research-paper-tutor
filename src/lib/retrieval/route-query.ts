/**
 * The deterministic query router (T0049; plan §8.1, §6.5, ADR-10). No model call: regular expressions and keywords
 * decide which categories a free-text question belongs to, which labelled elements it names ("Eq. 3", "Table 2",
 * "Fig. 1", "[12]"), whether reference chunks may be searched (§6.2: only when the question mentions a citation or a
 * reference number), and which rank-bonus priors fusion applies afterwards (§6.5).
 *
 * Selection modes A–F (§7.7) are chosen by the UI, not inferred here; they arrive with T0051+. The plan sketches this
 * module at `src/lib/research/route-query.ts`; it lives in `src/lib/retrieval/` because the T0049 ticket lists it
 * there and only retrieval uses it.
 */
import { RETRIEVAL_CONFIG, type RankBonusRule, type RetrievalConfig } from "./config.ts";

/** In precedence order: the first detected one is the route's `primary` category. */
export const QUERY_CATEGORIES = ["structural", "comparison", "math", "quantitative", "limitations", "general"] as const;
export type QueryCategory = (typeof QUERY_CATEGORIES)[number];

export type ReferenceKind = "equation" | "table" | "figure" | "section" | "appendix" | "theorem" | "citation";

export type ParsedReference = {
  kind: ReferenceKind;
  /** As written in the question, for the "could not find Table 7" note. */
  text: string;
  /**
   * Lower-case `document_elements.label` values to look up, in the forms the doc-v1 builder stores: `(3)`,
   * `table 2`, `figure 1`, `[12]` or `12.`. Empty for sections and appendices, which have no label (section-title
   * lookup is a follow-up).
   */
  labels: string[];
};

export type QueryRoute = {
  /** Every detected category in precedence order; `["general"]` when none is. */
  categories: QueryCategory[];
  primary: QueryCategory;
  references: ParsedReference[];
  /** The union of the references' labels, once each, at most {@link MAX_LABELS}. */
  labels: string[];
  /** Search reference (bibliography) chunks too. */
  includeReferences: boolean;
  /** The configured priors of the detected categories. */
  bonuses: RankBonusRule[];
};

export type RouteOptions = { paperCount: number; config?: Readonly<RetrievalConfig> };

/** Matches `search_elements_by_label`'s argument bound. */
export const MAX_LABELS = 20;

const NUMBER_LIST = (item: string) => `${item}(?:\\s*(?:,|&|and|or|to|–)\\s*${item})*`;
const EQ_ID = "\\(?\\s*(?:[A-Z]{1,3}[.-]?)?\\d{1,3}(?:\\.\\d{1,3})*[a-z]?\\s*\\)?";
const PATTERNS: ReadonlyArray<{ kind: ReferenceKind; pattern: RegExp }> = [
  { kind: "equation", pattern: new RegExp(`\\b(?:[Ee]qs?\\.?|[Ee]quations?|EQS?\\.?|EQUATIONS?)\\s*(${NUMBER_LIST(EQ_ID)})`, "g") },
  { kind: "table", pattern: new RegExp(`\\b(?:[Tt]ables?|TABLES?|[Tt]abs?\\.)\\s*(${NUMBER_LIST("(?:S\\s*)?(?:\\d+|[IVXL]+\\b)")})`, "g") },
  { kind: "figure", pattern: new RegExp(`\\b(?:[Ff]ig(?:ure)?s?\\.?|FIG(?:URE)?S?\\.?)\\s*(${NUMBER_LIST("(?:S\\s*)?\\d+[a-z]?")})`, "g") },
  { kind: "section", pattern: new RegExp(`(?:\\b[Ss]ections?|\\b[Ss]ecs?\\.|§)\\s*(${NUMBER_LIST("\\d+(?:\\.\\d+)*")})`, "g") },
  { kind: "appendix", pattern: /\b[Aa]ppendi(?:x|ces)\s+([A-Z](?:\.\d+)*)\b/g },
  { kind: "theorem", pattern: /\b(Theorem|Lemma|Proposition|Corollary|Definition)\s+(\d+(?:\.\d+)*)\b/gi },
  { kind: "citation", pattern: new RegExp(`\\[\\s*(${NUMBER_LIST("\\d{1,4}")})\\s*\\]`, "g") },
  { kind: "citation", pattern: /\b(?:[Rr]efs?\.|[Rr]eferences?|[Cc]itations?)\s*\[?\s*(\d{1,4})\s*\]?/g },
];

const ITEM_SPLIT = /\s*(?:,|&|\band\b|\bor\b|\bto\b|–)\s*/;
/** Pieces of a list like "3, 4 and 5" (ranges keep their endpoints only). */
const listItems = (list: string) => list.split(ITEM_SPLIT).map((item) => item.replace(/\s+/g, "")).filter((item) => item.length > 0);

function labelsFor(kind: ReferenceKind, match: RegExpExecArray): string[] {
  switch (kind) {
    case "equation":
      return listItems(match[1]).map((item) => `(${item.replace(/^\(|\)$/g, "").toLowerCase()})`);
    case "table":
      return listItems(match[1]).map((item) => `table ${item.toLowerCase()}`);
    case "figure":
      return listItems(match[1]).map((item) => `figure ${item.replace(/[a-z]$/, "").toLowerCase()}`);
    case "theorem":
      return [`${match[1].toLowerCase()} ${match[2]}`];
    case "citation":
      return listItems(match[1]).flatMap((item) => [`[${item}]`, `${item}.`]);
    case "section":
    case "appendix":
      return [];
  }
}

/** Every labelled reference in the question, in order of appearance. */
export function parseReferences(question: string): ParsedReference[] {
  const found: Array<ParsedReference & { index: number; end: number }> = [];
  for (const { kind, pattern } of PATTERNS) {
    for (const match of question.matchAll(new RegExp(pattern.source, pattern.flags))) {
      const index = match.index ?? 0;
      const end = index + match[0].length;
      // "Ref. [12]" is one reference, not two: a match overlapping an earlier one is skipped.
      if (found.some((other) => index < other.end && other.index < end)) continue;
      found.push({ kind, text: match[0].trim(), labels: labelsFor(kind, match), index, end });
    }
  }
  return found.sort((a, b) => a.index - b.index).map(({ kind, text, labels }) => ({ kind, text, labels }));
}

const QUANTITATIVE = /%|\b(?:accura(?:cy|te)|scores?|outperform\w*|results?|tables?|bleu|rouge|f1|p-values?|percent(?:age)?s?|metrics?|how (?:many|much|large|fast)|improv(?:e|es|ed|ement)s?|error rates?|speed-?ups?|significan(?:t|ce))\b/i;
const MATH_WORDS = /\b(?:alpha|beta|gamma|delta|epsilon|lambda|sigma|theta|mu|pi|omega|derive[sd]?|deriv(?:ation|ative)s?|prove[sn]?|proofs?|equations?|formulas?|formulae|theorems?|lemmas?|gradients?)\b/i;
const MATH_SYMBOLS = /\\[A-Za-z]+|\$|[α-ωΑ-Ω∑∫∂∇√∞≤≥≈∈∀∃]|[A-Za-z0-9][_^][A-Za-z0-9{]/;
const LIMITATIONS = /\b(?:limitations?|limits|weakness(?:es)?|assumptions?|assume[sd]?|critiques?|critici[sz]e[sd]?|fail(?:s|ed|ure|ures)?|drawbacks?|shortcomings?|caveats?)\b/i;
const MENTIONS_CITATION = /\b(?:cit(?:e|es|ed|ing|ation|ations)|bibliograph(?:y|ies)|reference list)\b/i;

/** Routes one free-text question over `paperCount` papers (§8.1). Pure and deterministic. */
export function routeQuery(question: string, options: RouteOptions): QueryRoute {
  const config = options.config ?? RETRIEVAL_CONFIG;
  const references = parseReferences(question);
  // Digits inside "Table 2" or "Eq. 3" are not a sign of a quantitative question.
  const rest = references.reduce((text, reference) => text.split(reference.text).join(" "), question);

  const detected = new Set<QueryCategory>();
  if (references.length > 0) detected.add("structural");
  if (options.paperCount >= 2) detected.add("comparison");
  if (MATH_WORDS.test(question) || MATH_SYMBOLS.test(question) || references.some((reference) => reference.kind === "equation")) detected.add("math");
  if (QUANTITATIVE.test(rest) || /\d/.test(rest) || references.some((reference) => reference.kind === "table")) detected.add("quantitative");
  if (LIMITATIONS.test(question)) detected.add("limitations");
  if (detected.size === 0) detected.add("general");
  const categories = QUERY_CATEGORIES.filter((category) => detected.has(category));

  const labels = [...new Set(references.flatMap((reference) => reference.labels))].slice(0, MAX_LABELS);
  const includeReferences = references.some((reference) => reference.kind === "citation") || MENTIONS_CITATION.test(question);
  const bonuses = categories.flatMap((category) =>
    category === "quantitative" || category === "math" || category === "limitations" ? [...(config.rankBonuses[category] ?? [])] : []);
  return { categories, primary: categories[0], references, labels, includeReferences, bonuses };
}

export type ArxivIdentifier = { id: string; version?: string; versionedId: string; sourceUrl: string };

export function parseArxivUrl(input: string): ArxivIdentifier {
  const invalid = () => new Error("Enter an arXiv abstract, PDF, or HTML URL, such as https://arxiv.org/abs/2401.12345.");
  if (input.length > 500 || /[\\\s%]/.test(input.trim())) throw invalid();
  let url: URL;
  try { url = new URL(input.trim()); } catch { throw invalid(); }
  if (!["https:", "http:"].includes(url.protocol) || !["arxiv.org", "www.arxiv.org", "export.arxiv.org"].includes(url.hostname) || url.username || url.password || url.port) throw invalid();
  const match = url.pathname.match(/^\/(abs|pdf|html)\/((?:\d{4}\.\d{4,5}|[a-z][a-z.-]*(?:\.[A-Z]{2})?\/\d{7}))(v[1-9]\d{0,4})?(\.pdf)?\/?$/);
  if (!match || (match[4] && match[1] !== "pdf")) throw invalid();
  const id = match[2];
  const date = id.includes("/") ? id.split("/")[1].slice(0, 4) : id.slice(0, 4);
  const month = Number(date.slice(2));
  if (month < 1 || month > 12) throw invalid();
  const version = match[3];
  const versionedId = `${id}${version ?? ""}`;
  return { id, ...(version ? { version } : {}), versionedId, sourceUrl: `https://arxiv.org/abs/${versionedId}` };
}

const NEW_STYLE_ID = /^\d{4}\.\d{4,5}(?:v[1-9]\d{0,4})?$/;
const OLD_STYLE_ID = /^[a-z][a-z.-]*(?:\.[A-Z]{2})?\/\d{7}(?:v[1-9]\d{0,4})?$/;

/** True for a new-style ("2401.12345") or old-style ("hep-th/9901001") arXiv identifier, with or without a version. */
export function isArxivId(value: string): boolean {
  return NEW_STYLE_ID.test(value) || OLD_STYLE_ID.test(value);
}

/**
 * Forgiving client-side input: turns an unambiguous arXiv identifier ("2401.12345", "arXiv:2401.12345v2",
 * "hep-th/9901001") or a scheme-less arXiv link ("arxiv.org/abs/2401.12345") into a full abstract URL.
 * Anything else is returned trimmed and unchanged so parseArxivUrl() still decides whether it is valid.
 */
export function normalizeArxivInput(input: string): string {
  const trimmed = input.trim();
  const identifier = trimmed.replace(/^arxiv:\s*/i, "");
  if (NEW_STYLE_ID.test(identifier) || OLD_STYLE_ID.test(identifier)) return `https://arxiv.org/abs/${identifier}`;
  if (/^(?:www\.|export\.)?arxiv\.org\//i.test(trimmed)) return `https://${trimmed}`;
  return trimmed;
}

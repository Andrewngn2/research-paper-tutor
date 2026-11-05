import { gunzipSync } from "node:zlib";
import { posix } from "node:path";

const MAX_EXPANDED_BYTES = 20 * 1024 * 1024;
const MAX_TEX_CHARS = 1_000_000;

function safePath(name: string): string {
  if (!name || name.startsWith("/") || name.includes("\\") || name.includes(":") || name.split("/").includes("..") || /[\x00-\x1f]/.test(name)) throw new Error("Unsafe source archive path.");
  return posix.normalize(name).replace(/^\.\//, "");
}

/** Read a conservative subset of tar in memory. No paths are written, no TeX is executed. */
export function readArxivSourceFiles(input: Uint8Array): Map<string, string> {
  let bytes = Buffer.from(input);
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes, { maxOutputLength: MAX_EXPANDED_BYTES });
  if (bytes.length > MAX_EXPANDED_BYTES) throw new Error("Source archive exceeds the expanded size limit.");
  const files = new Map<string, string>();
  if (bytes.subarray(0, 2048).toString("utf8").includes("\\documentclass") && !bytes.subarray(0, 512).includes(0)) {
    if (bytes.length > MAX_TEX_CHARS) throw new Error("Source text is too large.");
    files.set("main.tex", bytes.toString("utf8")); return files;
  }
  let count = 0;
  for (let offset = 0; offset + 512 <= bytes.length;) {
    const header = bytes.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    if (++count > 256) throw new Error("Too many source archive entries.");
    const field = (start: number, length: number) => header.subarray(start, start + length).toString("utf8").split("\0")[0];
    const prefix = field(345, 155);
    const name = safePath(`${prefix ? `${prefix}/` : ""}${field(0, 100)}`);
    const sizeField = field(124, 12).trim();
    const checksumField = field(148, 8).trim();
    if (!/^[0-7]+$/.test(sizeField) || !/^[0-7]+$/.test(checksumField)) throw new Error("Unsupported archive header.");
    const checksum = header.reduce((sum, value, index) => sum + (index >= 148 && index < 156 ? 32 : value), 0);
    if (checksum !== Number.parseInt(checksumField, 8)) throw new Error("Invalid source archive checksum.");
    const size = Number.parseInt(sizeField, 8);
    const kind = field(156, 1);
    if (!["", "0", "5"].includes(kind)) throw new Error("Source archive links and extensions are not supported.");
    if (offset + 512 + size > bytes.length || size > MAX_EXPANDED_BYTES) throw new Error("Truncated source archive.");
    if (kind !== "5" && /\.(tex|bbl)$/i.test(name)) {
      if (files.has(name) || size > MAX_TEX_CHARS) throw new Error("Duplicate or oversized source file.");
      files.set(name, new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(offset + 512, offset + 512 + size)));
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  if (!files.size) throw new Error("No supported LaTeX source files were found.");
  return files;
}

/** Conservative conversion: ambiguous roots, macros, missing includes and complex TeX fall back to PDF. */
export function parseArxivSource(bytes: Uint8Array): { title: string; content: string }[] {
  const files = readArxivSourceFiles(bytes);
  const roots = [...files.entries()].filter(([, content]) => /\\documentclass(?:\[.*?\])?\{/.test(content));
  if (roots.length !== 1) throw new Error("The main LaTeX document is ambiguous.");
  let expandedLength = 0;
  function expand(name: string, stack: string[] = []): string {
    if (stack.includes(name) || stack.length > 12) throw new Error("Cyclic or deeply nested source includes.");
    const source = files.get(name);
    if (source === undefined) throw new Error("A source include is missing.");
    expandedLength += source.length;
    if (expandedLength > MAX_TEX_CHARS) throw new Error("Expanded source is too large.");
    return source.replace(/(?<!\\)%[^\n]*/g, "").replace(/\\(?:input|include)\s*\{([^}]+)\}/g, (_, target: string) => {
      const path = safePath(target.trim());
      const filename = path.endsWith(".tex") || path.endsWith(".bbl") ? path : `${path}.tex`;
      const relative = posix.join(posix.dirname(name), filename);
      return expand(files.has(relative) ? relative : filename, [...stack, name]);
    });
  }
  const expanded = expand(roots[0][0]);
  if (/\\(?:newcommand|renewcommand|providecommand|def|edef|gdef|xdef|newenvironment|includeonly|catcode|csname|write|openout|read|if\w*|loop)\b/.test(expanded)) throw new Error("Custom TeX commands require PDF extraction.");
  let body = expanded.match(/\\begin\{document\}([\s\S]*?)\\end\{document\}/)?.[1];
  if (!body) throw new Error("The LaTeX document is incomplete.");
  if (/\\(?:input|include)\b/.test(body)) throw new Error("Unsupported source include syntax.");
  if (/\\bibliography\{/.test(body)) {
    const bibliography = [...files.keys()].filter((name) => name.endsWith(".bbl"));
    if (bibliography.length !== 1) throw new Error("The compiled bibliography is unavailable.");
    body = body.replace(/\\bibliography\{[^}]*\}/g, () => `\n\\section*{References}\n${expand(bibliography[0])}`);
  }
  // Preserve equations verbatim; unknown commands outside equations are unsafe to simplify.
  const math: string[] = [];
  body = body.replace(/\$\$[\s\S]*?\$\$|\$(?:\\.|[^$])*?\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\\begin\{(equation\*?|align\*?|gather\*?)\}[\s\S]*?\\end\{\1\}/g, (value) => { math.push(value); return `MATHPLACEHOLDER${math.length - 1}END`; });
  const allowed = new Set(["section", "subsection", "subsubsection", "chapter", "paragraph", "textbf", "textit", "textrm", "emph", "underline", "caption", "label", "ref", "eqref", "cite", "citep", "citet", "url", "href", "begin", "end", "item", "bibitem", "bibliographystyle", "maketitle", "includegraphics", "centering", "hline", "toprule", "midrule", "bottomrule", "footnote", "small", "noindent", "newline", "par"]);
  if ([...body.matchAll(/\\([a-zA-Z]+)/g)].some((match) => !allowed.has(match[1]))) throw new Error("Unsupported LaTeX markup requires PDF extraction.");
  body = body.replace(/\\(?:label|bibliographystyle|includegraphics)(?:\[[^\]]*\])?\{[^}]*\}/g, "")
    .replace(/\\(?:maketitle|centering|noindent|small)\b/g, "")
    .replace(/\\begin\{abstract\}/g, "\n\\section*{Abstract}\n")
    .replace(/\\(?:begin|end)\{[^}]*\}(?:\[[^\]]*\])?/g, "\n")
    .replace(/\\(?:textbf|textit|textrm|emph|underline|caption|footnote)\{([^{}]*)\}/g, "$1")
    .replace(/\\(?:item|bibitem)(?:\[[^\]]*\])?(?:\{[^}]*\})?/g, "\n• ")
    .replace(/\\(?:hline|toprule|midrule|bottomrule|newline|par)\b|\\\\/g, "\n");
  const sections: { title: string; content: string }[] = [];
  let title = "Front matter";
  let start = 0;
  const restore = (value: string) => value.replace(/MATHPLACEHOLDER(\d+)END/g, (_, index: string) => math[Number(index)]).trim();
  for (const match of body.matchAll(/\\(?:chapter|section|subsection|subsubsection|paragraph)\*?(?:\[[^\]]*\])?\{([^{}]+)\}/g)) {
    const content = restore(body.slice(start, match.index));
    if (content) sections.push({ title, content });
    title = restore(match[1]); start = match.index + match[0].length;
  }
  if (/\\(?:section|subsection|subsubsection)\b/.test(body.slice(start))) throw new Error("Unsupported section heading.");
  const content = restore(body.slice(start));
  if (content) sections.push({ title, content });
  if (sections.filter((section) => !/abstract|front matter|references/i.test(section.title)).reduce((sum, section) => sum + section.content.length, 0) < 500) throw new Error("Source has insufficient full text.");
  return sections;
}

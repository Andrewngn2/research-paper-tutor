export type PaperSection = {
  id: string;
  title: string;
  order: number;
  content: string;
};

const headingAliases = new Map<string, string>([
  ["abstract", "Abstract"],
  ["introduction", "Introduction"],
  ["background", "Background"],
  ["related work", "Related work"],
  ["literature review", "Literature review"],
  ["method", "Method"],
  ["methods", "Methods"],
  ["methodology", "Methodology"],
  ["materials and methods", "Materials and methods"],
  ["experimental methods", "Experimental methods"],
  ["experiment", "Experiment"],
  ["experiments", "Experiments"],
  ["results", "Results"],
  ["findings", "Findings"],
  ["discussion", "Discussion"],
  ["conclusion", "Conclusion"],
  ["conclusions", "Conclusions"],
]);

function normalizeHeading(line: string): string | null {
  const withoutNumber = line
    .trim()
    .replace(/^\d+(?:\.\d+)*[.)]?\s+/, "")
    .replace(/[.:]+$/, "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\s*&\s*/g, " and ")
    .toLocaleLowerCase("en-US");

  return headingAliases.get(withoutNumber) ?? null;
}

function makeSection(title: string, content: string, order: number): PaperSection {
  const slug = title.toLocaleLowerCase("en-US").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return { id: `section-${order}-${slug || "text"}`, title, order, content };
}

/**
 * Splits extracted text at recognized standalone section headings. If no known
 * heading is found, the complete input is returned as one "Full text" section.
 * Text before the first heading is kept in a "Front matter" section, and
 * unfamiliar headings remain verbatim in their surrounding section content.
 */
export function splitIntoSections(text: string): PaperSection[] {
  const lines = text.split(/\r?\n/);
  const sections: PaperSection[] = [];
  let currentTitle: string | null = null;
  let currentLines: string[] = [];

  function flushCurrent() {
    if (!currentTitle) return;
    const content = currentLines.join("\n").trim();
    sections.push(makeSection(currentTitle, content, sections.length + 1));
  }

  for (const line of lines) {
    const title = normalizeHeading(line);
    if (!title) {
      currentLines.push(line);
      continue;
    }

    if (currentTitle) {
      flushCurrent();
    } else {
      const frontMatter = currentLines.join("\n").trim();
      if (frontMatter) sections.push(makeSection("Front matter", frontMatter, sections.length + 1));
    }

    currentTitle = title;
    currentLines = [];
  }

  if (!currentTitle) {
    return text.trim() ? [makeSection("Full text", text, 1)] : [];
  }

  flushCurrent();
  return sections;
}

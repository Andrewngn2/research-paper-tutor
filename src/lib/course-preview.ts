import type { SectionGuide } from "./guides.ts";

export type PreviewItem = { label: string; detail: string };
export type UnitPreview = { background: PreviewItem[]; vocabulary: PreviewItem[]; paper: { focus: string; quote: string } };

/** A compact view of a saved guide for the course card. It adds no AI-generated claims. */
export function previewFromGuide(guide: SectionGuide): UnitPreview {
  const lesson = guide.beginner;
  if (lesson?.version === 2) return {
    background: (lesson.backgroundTopics ?? []).map((topic) => ({ label: topic.title, detail: topic.explanation })),
    vocabulary: [...lesson.essentialTerms, ...lesson.moreTerms].map((term) => ({ label: term.term, detail: term.definition })),
    paper: { focus: lesson.suitable ? lesson.mainIdea : lesson.reason, quote: lesson.sourceEvidence },
  };
  if (lesson) return {
    background: lesson.help ? [{ label: "Background idea", detail: lesson.help.background }] : [],
    vocabulary: [...lesson.essentialTerms, ...lesson.moreTerms].map((term) => ({ label: term.term, detail: term.definition })),
    paper: { focus: lesson.suitable ? lesson.mainIdea : lesson.reason, quote: lesson.sourceEvidence },
  };
  return {
    background: guide.prerequisiteConcepts.map((item) => ({ label: item.text, detail: "" })),
    vocabulary: guide.terminology.map((term) => ({ label: term.term, detail: term.meaning })),
    paper: { focus: guide.objective.text, quote: guide.objective.sourceEvidence },
  };
}

import {
  GeneratedQuestionDraftSetSchema,
  type QuestionSet,
  type SelectedSection,
} from "./questions.ts";
import { textContainsQuote } from "./quote-match.ts";

export class InvalidQuestionOutputError extends Error {
  constructor() {
    super("The generated question set did not match the required structure.");
    this.name = "InvalidQuestionOutputError";
  }
}

export function parseGeneratedQuestions(
  text: string,
  section: SelectedSection,
  createId: () => string = () => crypto.randomUUID(),
): QuestionSet {
  let candidate: unknown;
  try {
    candidate = JSON.parse(text);
  } catch {
    throw new InvalidQuestionOutputError();
  }

  const parsed = GeneratedQuestionDraftSetSchema.safeParse(candidate);
  if (!parsed.success) throw new InvalidQuestionOutputError();

  const sourceSection = { id: section.id, title: section.title, order: section.order };
  // Proposals are optional: drop any whose quote is not in the section rather than discarding valid questions.
  const supported = parsed.data.researchQuestions?.filter((question) => textContainsQuote(section.content, question.sourceEvidence));
  return {
    sourceSection,
    ...(supported ? { researchQuestions: supported.map((question) => ({ ...question, sourceSection })) } : {}),
    questions: parsed.data.questions.map((question) => ({
      ...question,
      id: createId(),
      sourceSection,
    })),
  };
}

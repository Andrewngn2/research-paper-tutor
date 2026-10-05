export const LEARNING_STAGES = [
  "PREVIEW",
  "READING",
  "CHECKPOINT",
  "FEEDBACK",
  "REVIEW",
  "NEXT_SECTION",
] as const;

export type LearningStage = (typeof LEARNING_STAGES)[number];

export type LearningFlowAction =
  | { type: "GUIDE_READY" }
  | { type: "QUESTIONS_READY" }
  | { type: "CHECKPOINT_COMPLETE" }
  | { type: "REVIEW_FEEDBACK" }
  | { type: "ADVANCE_SECTION"; hasNextSection: boolean }
  | { type: "ANSWER_EDITED" }
  | { type: "AI_REQUEST_FAILED" }
  | { type: "RESET" };

export function transitionLearningStage(
  stage: LearningStage,
  action: LearningFlowAction,
): LearningStage {
  if (action.type === "RESET") return "PREVIEW";

  switch (action.type) {
    case "GUIDE_READY":
      return stage === "PREVIEW" ? "READING" : stage;
    case "QUESTIONS_READY":
      return stage === "READING" ? "CHECKPOINT" : stage;
    case "CHECKPOINT_COMPLETE":
      return stage === "CHECKPOINT" ? "FEEDBACK" : stage;
    case "REVIEW_FEEDBACK":
      return stage === "FEEDBACK" ? "REVIEW" : stage;
    case "ADVANCE_SECTION":
      return stage === "REVIEW" ? (action.hasNextSection ? "PREVIEW" : "NEXT_SECTION") : stage;
    case "ANSWER_EDITED":
      return stage === "FEEDBACK" || stage === "REVIEW" ? "CHECKPOINT" : stage;
    case "AI_REQUEST_FAILED":
      return stage;
  }
}

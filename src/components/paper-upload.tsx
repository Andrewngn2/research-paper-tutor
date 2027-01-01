"use client";

import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, type ChangeEvent } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { z } from "zod";
import { formatFileSize, validatePaperFile } from "../lib/paper-file";
import { extractPaper, type PaperExtractionResult } from "../lib/pdf-extraction";
import { ANSWER_MAX, AnswerGradeSchema, type AnswerGrade } from "../lib/grading";
import type { Question, SelectedSection } from "../lib/questions";
import type { LearningFlowAction, LearningStage } from "../lib/learning-flow";
import { finishWhenGraded, withStageTransition } from "../lib/workspace-updates";
import { SavedAttemptSchema, findAttemptForAnswer, withSavedAttempt, withoutPaperAttempts, type SavedAttempt } from "../lib/attempts";
import { CheckpointChallengeResponseSchema } from "../lib/grade-challenge";
import { challengeErrorMessage } from "./grade-challenge";
import { summarizePaperAttempts } from "../lib/paper-results";
import { buildResults } from "../lib/results";
import { plainTitle } from "../lib/math-segments";
import { paperDisplayName } from "../lib/paper-display";
import { emptySectionProgress, emptyWorkspaceAnswer, MAX_ORIGINAL_PDF_BYTES, type WorkspaceAnswer, type PaperWorkspace, type SectionProgress, type WorkspaceProgress } from "../lib/paper-workspaces";
import { GenerationHistorySchema, GenerationResponseSchema, type GenerationArtifact } from "../lib/generation-cache";
import { generationRecoveryKey, generationRecoveryPrefix, readPendingGeneration, shouldRetainPendingGeneration, type PendingGeneration } from "../lib/workspace-recovery";
import { notifyAiUsageChanged } from "../lib/usage-events";
import { classifyGenerationFailure, generationRequestSignal, GENERATION_TIMEOUT_MS, stoppedMessage, type GenerationKind } from "../lib/generation-deadline";
import { usePaperWorkspace, readApiResponse, requireSignedInResponse } from "./use-paper-workspace";
import { useLessonLink } from "./use-lesson-link";
import PdfViewer, { type FigureAskRenderer } from "./pdf-viewer";
import { partForView, unitHref, type UnitPart } from "../lib/workspace-routes";
import WorkspaceNav, { paperHref, paperSummaryHref, workspaceView } from "./paper-library-sidebar";
import PaperLibrary from "./paper-library";
import ActivityTracker from "./activity-tracker";
import { ACTIVITY_DISPLAY_WEEKS, buildActivityCalendar } from "../lib/activity";
import ContinueLearning from "./continue-learning";
import PaperDetailsPanel from "./paper-details-panel";
import styles from "./paper-upload.module.css";
import AiSetupCard from "./ai-setup-card";
import BeginnerLesson from "./beginner-lesson";
import { CheckpointTurn, currentGrade, type LocalAnswer } from "./checkpoint-turn";
import { UNIT_STEPS, UnitPlan, lessonContents, unitLessonParts, type UnitStep } from "./unit-lesson";
import { PassagePane, useWideContainer } from "./split-reader";
import { PanelToggle, SessionBar, SessionMenu, barStyles } from "./harness/session-bar";
import { SessionBody, type PanelTab } from "./harness/side-panel";
import { ToolRow, UserTurn } from "./harness/turns";
import Composer from "./harness/composer";
import hx from "./harness/harness.module.css";
import { ResearchRequestError } from "./research/research-api";
import { researchPaperHref } from "../lib/paper-threads";
import { resolveResearchPaper } from "./research/resolve-paper";
import { AskFollowUp, FigureQuestion, UnitSession, type AnswerDraft, type ReaderQuestionTarget, type ThreadPart } from "./reader-questions";
import { ContentFlagsProvider } from "./content-flag";
import { findGradedAttemptId } from "../lib/content-flags";
import { appendReaderQuestion, checkpointFollowUpLabel, type ReaderQuestionEntry } from "../lib/reader-questions";
import { emptyBeginnerProgress, isHelpRequest, requestLessonHelp, type BeginnerProgress } from "../lib/beginner-lesson";
import { normalizeArxivInput, parseArxivUrl } from "../lib/arxiv-url";
import type { ArxivProgress } from "../lib/arxiv-stream";
import { buildSectionOutline, detectBadSplit, isBackMatterTitle, markOutlineReviewed, mergeOutlineEntryIntoPrevious, navigableSections, selectNavigableSectionId, setOutlineEntrySkipped, unmergeOutlineEntry, type SectionOutline } from "../lib/section-outline";
import SectionOutlinePanel from "./section-outline";
import PaperSynthesis from "./paper-synthesis";
import PaperRecheck, { RecheckHomePrompt, RecheckResults } from "./paper-recheck";
import { synthesisUnlock, type SynthesisProgress } from "../lib/synthesis";
import { recheckStatus, withLiveRecheck } from "../lib/synthesis-recheck";
import PaperOrientationCard from "./paper-orientation";
import type { SavedPaperOrientation } from "../lib/paper-orientation";
import { buildCourse, hydrateSectionAnswers } from "../lib/course";
import CoursePage from "./course-page";
import PassageText from "./passage-text";
import { useCommittedSelect } from "./use-committed-select";

/** Holds a view's space while its code loads, so the page doesn't jump. These views are all at least a screen tall. */
function ViewPlaceholder() {
  return <div aria-busy="true" style={{ minHeight: "100dvh" }} />;
}

// T0100: views that are never on the first screen of /dashboard or of a unit page load their code when first shown.
// Server rendering stays on, so a direct visit renders the same HTML as before and hydrates without a mismatch.
const PaperSummary = dynamic(() => import("./paper-summary"), { loading: () => <ViewPlaceholder /> });
const ProfilePanel = dynamic(() => import("./profile-panel"), { loading: () => <ViewPlaceholder /> });
const ResultsPage = dynamic(() => import("./results-page"), { loading: () => <ViewPlaceholder /> });

type AnswerActivity = { isGrading: boolean; gradingError: string | null; persistenceError: string | null; saving: boolean };
type PanelName = "passage" | "original" | "outline";
const NO_ARTIFACTS: GenerationArtifact[] = [];
const EMPTY_ACTIVITY: AnswerActivity = { isGrading: false, gradingError: null, persistenceError: null, saving: false };
const EMPTY_ANSWER: LocalAnswer = { ...emptyWorkspaceAnswer(), isGrading: false, gradingError: null, persistenceError: null };
const ARXIV_PROGRESS: Record<ArxivProgress, string> = {
  metadata: "Retrieving paper metadata…", html: "Extracting arXiv HTML…", latex: "Checking LaTeX source…", pdf: "Extracting the PDF fallback…", saving: "Saving your paper…",
};

/** Papers offered on an empty home page. Each one splits into clean sections when imported. */
const STARTER_PAPERS = [
  { arxivId: "1706.03762", title: "Attention Is All You Need" },
  { arxivId: "2106.09685", title: "LoRA" },
  { arxivId: "1512.03385", title: "Deep Residual Learning" },
];

/**
 * The signed-in workspace. It lives in the dashboard layout so drafts, in-flight AI requests, and a selected PDF
 * survive moving between pages; the URL decides which page (home, library, paper, results) is shown.
 */
export default function PaperUpload({ feedbackUrl = null, researchEnabled = false, aiSetupNeeded = false }: { feedbackUrl?: string | null; researchEnabled?: boolean; aiSetupNeeded?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const view = workspaceView(pathname, searchParams);
  const workspace = usePaperWorkspace();
  const { paper, progress, updateProgress, updateSection } = workspace;
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [extraction, setExtraction] = useState<PaperExtractionResult | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [arxivUrl, setArxivUrl] = useState("");
  const [arxivProgress, setArxivProgress] = useState<ArxivProgress | null>(null);
  const [arxivError, setArxivError] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const arxivInputRef = useRef<HTMLTextAreaElement>(null);
  // What the home composer does with a paper: teach it step by step, or open it for questions (research workspace).
  const [homeMode, setHomeMode] = useState<"learn" | "ask">("learn");
  const [isOpeningResearch, setIsOpeningResearch] = useState(false);
  const researchController = useRef<AbortController | null>(null);
  useEffect(() => () => researchController.current?.abort(), []);
  const learningPanelRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  // T0096: a finished request can unmount the control that started it. These hand focus to the result instead.
  const pendingMainFocus = useRef(false);
  const pendingGenerationFocus = useRef(false);
  // Measure main and sidebar together: hiding the sidebar widens the main column, which would make the split flicker.
  const paperLayoutRef = useRef<HTMLDivElement>(null);
  const passageRef = useRef<HTMLDivElement>(null);
  const wideLayout = useWideContainer(paperLayoutRef, 1000);
  // The side panel follows the step until the learner picks a tab or closes it (null); undefined means "follow".
  const [panelChoice, setPanelChoice] = useState<PanelName | null | undefined>(undefined);
  const [lastPanel, setLastPanel] = useState<PanelName>("passage");
  // A turn the learner asked to see again from the plan or the score list; cleared when the thread moves on.
  const [jump, setJump] = useState<{ turn: string | null; count: number }>({ turn: null, count: 0 });
  const [editingQuestion, setEditingQuestion] = useState<string | null>(null);
  const arxivController = useRef<AbortController | null>(null);
  useEffect(() => () => arxivController.current?.abort(), []);
  const [paperOpening, setPaperOpening] = useState(false);
  const [answerActivity, setAnswerActivity] = useState<Record<string, AnswerActivity>>({});
  const [isGenerating, setIsGenerating] = useState(false);
  const [guideError, setGuideError] = useState<string | null>(null);
  const [questionError, setQuestionError] = useState<string | null>(null);
  // A refusal the server will repeat (SECTION_NOT_SUITABLE: too short, nothing to teach) shows no Retry (F163).
  const [generationErrorFinal, setGenerationErrorFinal] = useState(false);
  const [isGeneratingGuide, setIsGeneratingGuide] = useState(false);
  const [savedAttempts, setSavedAttempts] = useState<SavedAttempt[]>([]);
  const [attemptsError, setAttemptsError] = useState<string | null>(null);
  const [attemptsLoading, setAttemptsLoading] = useState(true);
  const [legacyCount, setLegacyCount] = useState(0);
  const [isClaimingLegacy, setIsClaimingLegacy] = useState(false);
  const [claimFeedback, setClaimFeedback] = useState<string | null>(null);
  const [deletingAttemptId, setDeletingAttemptId] = useState<string | null>(null);
  const [deletingAllAttempts, setDeletingAllAttempts] = useState(false);
  const [deleteFeedback, setDeleteFeedback] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [storeOriginal, setStoreOriginal] = useState(false);
  const [pdfSaving, setPdfSaving] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deletingPaper, setDeletingPaper] = useState(false);
  const [paperDeleteError, setPaperDeleteError] = useState<string | null>(null);
  const [loadedArtifacts, setArtifacts] = useState<GenerationArtifact[]>([]);
  // The paper whose outline the learner reopened from the toolbar; an unreviewed outline is shown regardless.
  const [outlinePaperId, setOutlinePaperId] = useState<string | null>(null);
  // The paper whose four-part synthesis is open.
  const [synthesisPaperId, setSynthesisPaperId] = useState<string | null>(null);
  // The paper whose just-graded re-check comparison stays open until the learner closes it.
  const [recheckResultPaperId, setRecheckResultPaperId] = useState<string | null>(null);
  // The paper whose "Before you read" orientation the learner opened from the toolbar.
  const [orientationPaperId, setOrientationPaperId] = useState<string | null>(null);
  // Loading state is derived from which section's saved history has finished loading.
  const [historyStatus, setHistoryStatus] = useState<{ key: string | null; error: string | null }>({ key: null, error: null });
  const pdfUrlRef = useRef<string | null>(null);
  const [olderGuides, setOlderGuides] = useState<number | null>(null);
  const [olderQuestions, setOlderQuestions] = useState<number | null>(null);
  const extractionRequest = useRef(0);
  const questionGenerationRequest = useRef(0);
  const guideGenerationRequest = useRef(0);
  // T0098: Stop for the running lesson or question request, the control that started it, and what was last stopped.
  const generationStop = useRef<AbortController | null>(null);
  const stoppedGenerationTrigger = useRef<HTMLElement | null>(null);
  const [stoppedGeneration, setStoppedGeneration] = useState<{ kind: GenerationKind; regenerate: boolean } | null>(null);
  useEffect(() => () => generationStop.current?.abort(), []);
  const gradingSession = useRef(0);
  const pendingOperations = useRef(new Map<string, PendingGeneration>());
  const id = useId();
  const [streamingGrade, setStreamingGrade] = useState<string | null>(null);
  const fileInputId = `${id}-paper`;
  const descriptionId = `${id}-description`;
  const selectionId = `${id}-selection`;
  const errorId = `${id}-error`;
  const describedBy = `${descriptionId} ${selectionId}${error ? ` ${errorId}` : ""}`;
  // Lessons, navigation, progress and completion use the outline's included sections; merged runs get derived ids.
  const outlineEntries = buildSectionOutline(paper?.sections ?? [], progress.outline);
  const sections = navigableSections(outlineEntries);
  const selectedSectionId = selectNavigableSectionId(outlineEntries, progress.sectionId) ?? "";
  // T0086: the paper route shows the paper as a course, derived from the saved progress.
  const course = useMemo(() => paper ? buildCourse({ sections: paper.sections, progress }) : null, [paper, progress]);
  // The Library card of the open paper shows its live course; other rows show the summary saved with their progress.
  const libraryCourses = paper && course ? workspace.papers.map((row) => row.id === paper.id ? { ...row, course: course.summary } : row) : workspace.papers;
  const outlineOpen = paper !== null && (progress.outline?.reviewed === false || outlinePaperId === paper.id);
  const synthesisOpen = paper !== null && !outlineOpen && synthesisPaperId === paper.id;
  const synthesisGate = synthesisUnlock(sections.map(({ id: sectionId }) => sectionId), progress.sections);
  const synthesisStarted = progress.synthesis?.startedAt != null;
  // T0036: a due or postponed re-check hides the earlier synthesis answers until it is answered or dismissed.
  const now = new Date();
  const recheck = recheckStatus(paper ? progress.synthesis : undefined, now);
  const recheckPending = recheck.kind === "due" || recheck.kind === "postponed";
  const recheckResultOpen = paper !== null && recheck.kind === "answered" && recheckResultPaperId === paper.id;
  const libraryPapers = withLiveRecheck(workspace.papers, paper?.id ?? null, progress.synthesis, now);
  // Results reads both live values for the open paper: its course summary and its re-check.
  const resultsPapers = withLiveRecheck(libraryCourses, paper?.id ?? null, progress.synthesis, now);
  const orientationOpen = paper !== null && !outlineOpen && !synthesisOpen && orientationPaperId === paper.id;
  // The outline, the paper test and the orientation each replace the lesson thread while open.
  const panelOpen = outlineOpen || synthesisOpen || orientationOpen;
  const selectedSection = sections.find(({ id }) => id === selectedSectionId) ?? sections[0];
  const sectionProgress = progress.sections[selectedSectionId] ?? emptySectionProgress();
  const { stage, questionIndex, activeView } = sectionProgress;
  // Saved-version selects apply a choice on Enter or blur when arrowed through, not on each step (T0112, F147).
  const guideVersionSelect = useCommittedSelect(sectionProgress.guideId ?? "", (guideId) => updateSection(selectedSectionId, (current) => ({ ...current, guideId: guideId || null, activeView: "guide", stage: current.stage === "PREVIEW" ? "READING" : current.stage })));
  const questionVersionSelect = useCommittedSelect(sectionProgress.questionSetId ?? "", (questionSetId) => updateSection(selectedSectionId, (current) => ({ ...current, questionSetId: questionSetId || null, activeView: "questions", questionIndex: 0, stage: "CHECKPOINT" })));
  const historyKey = paper?.id && selectedSectionId ? JSON.stringify([paper.id, selectedSectionId, sectionProgress.guideId ?? null, sectionProgress.questionSetId ?? null]) : null;
  const historyLoading = historyKey !== null && historyStatus.key !== historyKey;
  const historyError = historyKey !== null && historyStatus.key === historyKey ? historyStatus.error : null;
  const artifacts = historyKey ? loadedArtifacts : NO_ARTIFACTS;
  const guideArtifact = artifacts.find((item) => item.id === sectionProgress.guideId && item.kind === "guide");
  const questionArtifact = artifacts.find((item) => item.id === sectionProgress.questionSetId && item.kind === "questions");
  const guide = guideArtifact?.kind === "guide" ? guideArtifact.content : null;
  const questionSet = questionArtifact?.kind === "questions" ? questionArtifact.content : null;
  const unitFlowEnabled = guide?.beginner?.version === 2;
  const unitProgress = guideArtifact && guide?.beginner ? sectionProgress.beginner?.[guideArtifact.id] ?? emptyBeginnerProgress(guide.beginner.version === 2 ? guide.beginner.backgroundTopics?.length ?? 0 : undefined) : null;
  const sectionIndex = selectedSection ? sections.findIndex(({ id }) => id === selectedSection.id) : -1;
  const hasNextSection = sectionIndex >= 0 && sectionIndex < sections.length - 1;
  const selectedPaperId = paper?.id ?? null;
  const paperResults = selectedPaperId ? summarizePaperAttempts(savedAttempts, selectedPaperId) : null;
  const hasQuestions = questionSet !== null && ["CHECKPOINT", "FEEDBACK", "REVIEW"].includes(stage);
  const answers: Record<string, LocalAnswer> = Object.fromEntries(Object.entries(sectionProgress.answers).map(([key, answer]) => {
    const activity = answerActivity[key] ?? EMPTY_ACTIVITY;
    return [key, { ...answer, isGrading: activity.isGrading, gradingError: activity.gradingError, persistenceError: activity.persistenceError, persistence: activity.saving ? "saving" : answer.persistence }];
  }));
  const unitAllGraded = Boolean(questionSet?.questions.every((question) => answers[question.id]?.grade && answers[question.id]?.gradedAnswer === answers[question.id]?.draft));
  const learningReady = extraction?.status === "success" && sections.length > 0;
  // A unit's questions join its thread once it reached them; older lessons switch between lesson and checkpoint.
  const questionsShown = hasQuestions && (activeView === "questions" || (unitFlowEnabled && (unitProgress?.unitStep === "apply" || unitProgress?.unitStep === "feedback")));
  const reachedStep: UnitStep = questionsShown || activeView === "questions" ? "reading" : unitProgress?.unitStep === "vocabulary" ? "vocabulary" : unitProgress?.unitStep === "background" || !unitProgress?.unitStep ? "background" : "reading";
  // Questions arrive one at a time: up to the open one, and any already answered.
  const shownQuestions = Math.max(questionIndex, questionSet?.questions.findLastIndex((question) => (answers[question.id]?.submitted ?? null) !== null) ?? -1) + 1;
  const lessonStep = activeView === "guide" && guide?.beginner?.suitable && guideArtifact ? unitFlowEnabled ? unitProgress?.unitStep : unitProgress?.step : null;
  const busy = paperOpening || isExtracting || pdfSaving || isGenerating || isGeneratingGuide || Object.values(answerActivity).some((item) => item.isGrading || item.saving);
  // A sidebar lesson-question link opens its section once the paper is idle, as the outline would. Revealing it only
  // changes what is on screen (closes the outline/synthesis/orientation panels, opens the passage pane), never progress.
  const lessonFocusId = useLessonLink({
    paper: (view.name === "paper" || view.name === "unit") && paper?.id === view.paperId ? paper : null,
    pathSectionId: view.name === "unit" ? view.sectionId : null,
    part: view.name === "unit" ? view.part : null,
    progress, selectedSectionId, ready: !busy && !historyLoading, selectSection,
    reveal: () => { setOutlinePaperId(null); setSynthesisPaperId(null); setOrientationPaperId(null); setPanelChoice(undefined); },
  });
  // With room beside the thread, the passage opens for the Read step, the questions (also while they are written) and a linked question; older
  // reading guides open the original paper instead.
  const legacyGuideOpen = activeView === "guide" && Boolean(guide) && !guide?.beginner && stage !== "PREVIEW";
  const defaultPanel: PanelName | null = !wideLayout ? null
    : !learningReady || legacyGuideOpen ? "original"
    : lessonStep === "reading" || lessonStep === "practice" || questionsShown || (unitFlowEnabled && activeView === "questions") || lessonFocusId !== null ? "passage" : null;
  const panelName = panelOpen || (panelChoice === "passage" && !selectedSection) ? null : panelChoice === undefined ? defaultPanel : panelChoice;
  if (panelName !== null && panelName !== lastPanel) setLastPanel(panelName);
  // Where the thread is; once it moves on, an earlier jump no longer applies.
  const threadPlace = JSON.stringify([selectedSectionId, activeView, reachedStep, questionIndex, isGenerating, isGeneratingGuide, questionSet ? answers[questionSet.questions[questionIndex]?.id ?? ""]?.isGrading ?? false : false]);
  const [lastThreadPlace, setLastThreadPlace] = useState(threadPlace);
  if (threadPlace !== lastThreadPlace) { setLastThreadPlace(threadPlace); if (jump.turn !== null) setJump((current) => ({ turn: null, count: current.count + 1 })); }
  function jumpTo(turn: string) { setJump((current) => ({ turn, count: current.count + 1 })); }
  const sectionSelect = useCommittedSelect(selectedSection?.id ?? "", openSection);
  const canStartCheckpoint = Boolean(guide?.beginner) || stage === "READING" || Boolean(paper?.metadata?.arxivId && !questionSet);
  // Figure questions need a saved paper and a section whose text goes with the cropped image.
  const figureAsk: FigureAskRenderer | undefined = paper && selectedSection
    ? (crop, close) => <FigureQuestion key={`${paper.id}:${selectedSection.id}`} paperId={paper.id} section={selectedSection} crop={crop} onSave={saveReaderQuestion} onClose={close} />
    : undefined;

  /** Owns the object URL for the selected PDF; the previous URL is revoked on every change. */
  function replaceSelectedFile(file: File | null) {
    if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    pdfUrlRef.current = file ? URL.createObjectURL(file) : null;
    setSelectedFile(file);
    setPdfUrl(pdfUrlRef.current);
  }
  useEffect(() => () => { if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current); pdfUrlRef.current = null; }, []);

  /**
   * Saves an answered reader question to the section it was asked about. It is dropped if another paper opened while it was
   * pending, because section ids repeat across papers. It never touches lesson or checkpoint outcomes.
   */
  function saveReaderQuestion(entry: ReaderQuestionEntry, target: ReaderQuestionTarget) {
    updateSection(target.sectionId, (current) => ({ ...current, readerQuestions: appendReaderQuestion(current.readerQuestions, entry) }), target.paperId);
  }
  /** Saves a synthesis change to the paper it was made on; dropped if another paper opened meanwhile. */
  function updateSynthesis(update: (current: SynthesisProgress | undefined) => SynthesisProgress | undefined, paperId: string) {
    updateProgress((current) => ({ ...current, synthesis: update(current.synthesis) }), paperId);
  }

  function renderRecheck(paperId: string, onClose?: () => void) {
    return <PaperRecheck
      key={paperId}
      paperId={paperId}
      status={recheck}
      onChange={updateSynthesis}
      ensureSaved={workspace.flush}
      onGraded={() => setRecheckResultPaperId(paperId)}
      onDone={() => setRecheckResultPaperId(null)}
      onClose={onClose}
    />;
  }
  function setActiveView(view: "guide" | "questions") { updateSection(selectedSectionId, (current) => ({ ...current, activeView: view })); }
  /**
   * On a unit route, names the part now shown in the URL, so a reload or shared link opens it (T0118, F133, F134).
   * The new URL is marked applied first, so the unit effect leaves the view and any open panel as they are.
   */
  function replaceUnitPart(part: UnitPart | null) {
    if (view.name !== "unit" || !paper || view.part === part) return;
    appliedUnit.current = JSON.stringify([paper.id, view.sectionId, part]);
    router.replace(unitHref(paper.id, view.sectionId, part ? { part } : undefined), { scroll: false });
  }
  function changeMode(mode: "guide" | "questions") { setActiveView(mode); replaceUnitPart(partForView(mode)); }
  function openSynthesis() { if (!paper) return; setOutlinePaperId(null); setOrientationPaperId(null); setSynthesisPaperId(paper.id); replaceUnitPart("test"); }
  /** Closing the Paper test drops `?part=test`; the part-less URL keeps the unit's saved view. */
  function closeSynthesis() { setSynthesisPaperId(null); replaceUnitPart(null); }
  function setQuestionIndex(update: (current: number) => number) { updateSection(selectedSectionId, (current) => ({ ...current, questionIndex: update(current.questionIndex) })); }
  // An action that leaves the stage as it is changes nothing, so it is skipped (T0100).
  function transition(action: LearningFlowAction) { updateSection(selectedSectionId, (current) => withStageTransition(current, action)); }
  // The unit flow has no "View section feedback" step, so the last grade finishes the unit.
  function finishUnit(section: SectionProgress) { return unitFlowEnabled && questionSet ? finishWhenGraded(section, questionSet.questions.map(({ id }) => id)) : section; }
  function updateAnswer(questionId: string, changes: Partial<WorkspaceAnswer> & Partial<AnswerActivity>) {
    const { isGrading, gradingError, persistenceError, saving, ...savedChanges } = changes;
    updateSection(selectedSectionId, (current) => finishUnit({ ...current, answers: { ...current.answers, [questionId]: { ...(current.answers[questionId] ?? emptyWorkspaceAnswer()), ...savedChanges } } }));
    setAnswerActivity((current) => ({ ...current, [questionId]: { ...(current[questionId] ?? EMPTY_ACTIVITY), ...(isGrading === undefined ? {} : { isGrading }), ...(gradingError === undefined ? {} : { gradingError }), ...(persistenceError === undefined ? {} : { persistenceError }), ...(saving === undefined ? {} : { saving }) } }));
  }

  async function refreshAttempts() {
    setAttemptsLoading(true);
    await loadAttempts();
  }
  // Initial load relies on attemptsLoading starting as true, so it sets state only after the request.
  async function loadAttempts() {
    try {
      const result: unknown = await readApiResponse(await fetch("/api/attempts", { cache: "no-store" }));
      const parsed = z.object({ attempts: SavedAttemptSchema.array(), legacyCount: z.number().int().nonnegative() }).parse(result);
      setSavedAttempts(parsed.attempts);
      setLegacyCount(parsed.legacyCount);
      setAttemptsError(null);
    } catch (loadError) { setAttemptsError(loadError instanceof Error ? loadError.message : "Saved attempts could not be loaded."); }
    finally { setAttemptsLoading(false); }
  }
  useEffect(() => { void loadAttempts(); }, []);

  async function claimLegacyAttempts() {
    setIsClaimingLegacy(true);
    setClaimFeedback(null);
    try {
      const result = z.object({ claimedCount: z.number().int().nonnegative() }).parse(await readApiResponse(await fetch("/api/attempts/claim", { method: "POST" })));
      setClaimFeedback(result.claimedCount ? `${result.claimedCount} older attempts moved to this account.` : "No unclaimed attempts remain in this browser profile.");
      await refreshAttempts();
    } catch (claimError) { setClaimFeedback(claimError instanceof Error ? claimError.message : "Older attempts could not be claimed."); }
    finally { setIsClaimingLegacy(false); }
  }

  async function deleteSavedAttempts(attemptId?: string) {
    const label = attemptId ? "this saved attempt" : "all saved attempts, including attempts for other papers";
    if (!window.confirm(`Permanently delete ${label}? This cannot be undone.`)) return;
    setDeleteError(null);
    setDeleteFeedback(null);
    if (attemptId) setDeletingAttemptId(attemptId);
    else setDeletingAllAttempts(true);
    try {
      const response = await fetch(attemptId ? `/api/attempts/${encodeURIComponent(attemptId)}` : "/api/attempts", { method: "DELETE" });
      requireSignedInResponse(response);
      const result: unknown = await response.json();
      if (!response.ok || typeof result !== "object" || result === null || !("deletedCount" in result)
        || typeof result.deletedCount !== "number" || !Number.isSafeInteger(result.deletedCount) || result.deletedCount < 0) {
        throw new Error(typeof result === "object" && result !== null && "error" in result && typeof result.error === "string" ? result.error : "Saved attempts could not be deleted.");
      }
      setSavedAttempts((current) => attemptId ? current.filter(({ id }) => id !== attemptId) : []);
      setDeleteFeedback(attemptId ? "Saved attempt deleted." : `${result.deletedCount} saved attempt${result.deletedCount === 1 ? "" : "s"} deleted.`);
    } catch (deletionError: unknown) {
      setDeleteError(deletionError instanceof Error ? deletionError.message : "Saved attempts could not be deleted. Try again.");
    } finally {
      setDeletingAttemptId(null);
      setDeletingAllAttempts(false);
    }
  }

  /** T0079: permanently deletes the open paper after the learner confirms, then returns to the library. */
  async function deleteOpenPaper(paperId: string, title: string) {
    if (!window.confirm(`Permanently delete “${title}”? Its lessons, checkpoints, saved answers, flags, reader questions and stored PDF will be deleted. This cannot be undone.`)) return;
    setDeletingPaper(true);
    setPaperDeleteError(null);
    // The URL still names the paper until navigation commits; mark it requested so the route effect does not reopen it.
    requestedPaper.current = paperId;
    try {
      await workspace.deletePaper(paperId);
      invalidateRequests();
      replaceSelectedFile(null);
      setExtraction(null);
      if (workspace.userId) {
        const prefix = generationRecoveryPrefix(workspace.userId, paperId);
        for (const key of [...pendingOperations.current.keys()]) if (key.startsWith(prefix)) pendingOperations.current.delete(key);
      }
      setNotice(`Deleted “${title}” and everything saved with it.`);
      router.push("/dashboard/papers");
      // The paper's deletion removed its attempts on the server; drop them here without a reload (T0127).
      setSavedAttempts((current) => withoutPaperAttempts(current, paperId));
    } catch (deletionError: unknown) {
      setPaperDeleteError(deletionError instanceof Error ? deletionError.message : "The paper could not be deleted. Try again.");
    } finally {
      setDeletingPaper(false);
    }
  }

  async function saveCompletedAttempt(question: Question, answerText: string, grade: AnswerGrade) {
    if (!selectedSection || !paper) return;
    const session = gradingSession.current;
    updateAnswer(question.id, { saving: true, persistenceError: null });
    try {
      const saved = await readApiResponse(await fetch("/api/attempts", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paper: { id: paper.id, filename: paper.filename }, section: { id: selectedSection.id, title: selectedSection.title, order: selectedSection.order }, question: question.question, answer: answerText, grade }),
      }));
      if (session !== gradingSession.current) return;
      // The attempt id lets this grade be challenged later (T0033).
      const attemptId = z.object({ id: z.string().uuid() }).safeParse(saved);
      updateAnswer(question.id, { persistence: "saved", saving: false, persistenceError: null, ...(attemptId.success ? { attemptId: attemptId.data.id } : {}) });
      // The saved attempt is added locally instead of reloading every attempt (T0127); a response without it reloads.
      const listed = z.object({ attempt: SavedAttemptSchema }).safeParse(saved);
      if (listed.success) setSavedAttempts((current) => withSavedAttempt(current, listed.data.attempt));
      else await refreshAttempts();
    } catch (saveError) {
      if (session !== gradingSession.current) return;
      updateAnswer(question.id, { persistence: "failed", saving: false, persistenceError: saveError instanceof Error ? saveError.message : "The attempt could not be saved. Retry saving without grading again." });
    }
  }

  async function gradeAnswer(question: Question, answerText: string) {
    if (isHelpRequest(answerText)) {
      if (guide?.beginner && guideArtifact) {
        updateSection(selectedSectionId, (current) => ({ ...current, activeView: "guide", beginner: { ...current.beginner, [guideArtifact.id]: requestLessonHelp(current.beginner?.[guideArtifact.id] ?? emptyBeginnerProgress()) } }));
      } else updateAnswer(question.id, { gradingError: "Asking for help is not a failed attempt. Open the Beginner lesson view and create a beginner lesson version for vocabulary, a simpler explanation and smaller questions. Your existing work stays saved." });
      return;
    }
    if (!selectedSection || !paper) return;
    const session = gradingSession.current;
    const existing = answers[question.id];
    if (existing?.grade && existing.gradedAnswer === answerText) {
      if (existing.persistence !== "saved") await saveCompletedAttempt(question, answerText, existing.grade);
      return;
    }
    updateAnswer(question.id, { draft: answerText, submitted: answerText, grade: null, gradedAnswer: null, gradingError: null, isGrading: true, persistence: "idle", attemptId: null, challengedGrade: null });
    try {
      const result = await readApiResponse(await fetch("/api/grade", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: question.question, gradingRubric: question.gradingRubric, sourceSection: selectedSection, answer: answerText }),
      }));
      if (session !== gradingSession.current) return;
      const parsed = AnswerGradeSchema.safeParse(result);
      if (!parsed.success || parsed.data.maxScore !== question.gradingRubric.length) throw new Error("The grading result could not be read. Try grading again.");
      updateAnswer(question.id, { grade: parsed.data, gradedAnswer: answerText, questionSetId: sectionProgress.questionSetId, gradingError: null, isGrading: false });
      // A grade that just arrived writes its feedback out; reopening saved feedback shows it at once.
      setStreamingGrade(question.id);
      await saveCompletedAttempt(question, answerText, parsed.data);
    } catch (gradingError) {
      if (session !== gradingSession.current) return;
      updateAnswer(question.id, { gradingError: gradingError instanceof Error ? gradingError.message : "Grading could not be completed.", isGrading: false });
    } finally { notifyAiUsageChanged(); }
  }

  /**
   * Challenges a saved checkpoint grade once (T0033). Resolves to an error message, or null on success. The re-grade is
   * written to the paper and section the challenge started on, and dropped if another paper opened meanwhile.
   */
  async function challengeCheckpointGrade(attemptId: string, questionId: string, reason: string): Promise<string | null> {
    const paperId = paper?.id;
    const sectionId = selectedSectionId;
    try {
      const response = await fetch("/api/challenges", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "checkpoint", attemptId, questionId, reason }),
      });
      requireSignedInResponse(response);
      let body: unknown = null;
      try { body = await response.json(); } catch { /* A non-JSON gateway error has no message worth showing. */ }
      if (!response.ok) {
        // Already challenged (for example in another tab): reload so the stored decision shows.
        if (response.status === 409) void refreshAttempts();
        return challengeErrorMessage(body);
      }
      const parsed = CheckpointChallengeResponseSchema.safeParse(body);
      if (!parsed.success) {
        void refreshAttempts();
        return "The challenge result could not be read. Reload to see whether it was saved.";
      }
      setSavedAttempts((current) => current.map((attempt) => attempt.id === parsed.data.attemptId ? { ...attempt, challenge: parsed.data.challenge } : attempt));
      const { challenge } = parsed.data;
      if (challenge.status === "complete" && paperId) {
        updateSection(sectionId, (current) => {
          // Skipped when the answer was re-graded meanwhile (its grade cleared or a newer attempt recorded).
          const answer = current.answers[questionId];
          return answer?.grade && (!answer.attemptId || answer.attemptId === attemptId) ? { ...current, answers: { ...current.answers, [questionId]: { ...answer, challengedGrade: challenge.regrade } } } : current;
        }, paperId);
      }
      return null;
    } catch (challengeError: unknown) {
      return challengeError instanceof Error && challengeError.message.startsWith("Log in") ? challengeError.message : challengeErrorMessage(null);
    } finally { notifyAiUsageChanged(); }
  }

  function invalidateRequests() {
    extractionRequest.current += 1;
    questionGenerationRequest.current += 1;
    guideGenerationRequest.current += 1;
    gradingSession.current += 1;
    setAnswerActivity({});
    setIsGenerating(false);
    setIsGeneratingGuide(false);
    setStoppedGeneration(null);
    setGuideError(null);
    setQuestionError(null);
    setGenerationErrorFinal(false);
  }

  async function handleSelection(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || busy) return;
    const validationError = validatePaperFile(file);
    if (validationError) { setError(validationError); return; }
    if (!await workspace.clearPaper()) { setError("Resolve the save problem before changing papers."); return; }
    invalidateRequests();
    replaceSelectedFile(file);
    setExtraction(null);
    setError(null);
    setPdfError(null);
    setNotice(null);
    setArtifacts([]);
  }

  async function saveOriginalPdf(loaded: PaperWorkspace, file: File) {
    if (loaded.hasPdf) return;
    setPdfSaving(true);
    setPdfError(null);
    try {
      if (file.size > MAX_ORIGINAL_PDF_BYTES) throw new Error("Original PDF storage supports files up to 20 MB. Your extracted text and learning work can still be saved.");
      // The server stores the file itself; retrying after a lost response is safe (it never overwrites a saved original).
      await readApiResponse(await fetch(`/api/papers/${loaded.id}/pdf/upload`, {
        method: "POST", headers: { "Content-Type": "application/pdf" }, body: file,
      }));
      workspace.markPdfSaved();
    } catch (uploadError) { setPdfError(uploadError instanceof Error ? uploadError.message : "Your original PDF could not be saved. Retry without generating any learning materials."); }
    finally { setPdfSaving(false); }
  }

  async function handleExtraction() {
    if (!selectedFile || busy) return;
    const request = ++extractionRequest.current;
    setIsExtracting(true);
    setError(null);
    try {
      const result = extraction?.status === "success" ? extraction : await extractPaper(selectedFile);
      if (request !== extractionRequest.current) return;
      setExtraction(result);
      if (result.status !== "success") return;
      const saved = await workspace.savePaper(result.filename, result.text);
      if (request !== extractionRequest.current) return;
      pendingMainFocus.current = true;
      router.push(paperHref(saved.paper.id));
      setNotice(saved.duplicate ? "Already in your library — your saved work is restored." : null);
      if (storeOriginal && !saved.paper.hasPdf) await saveOriginalPdf(saved.paper, selectedFile);
    } catch (saveError) { setError(saveError instanceof Error ? saveError.message : "The paper could not be saved. Retry saving before generating a guide."); }
    finally { if (request === extractionRequest.current) setIsExtracting(false); }
  }

  async function handleArxivImport(input = arxivUrl) {
    if (busy || arxivController.current) return;
    const url = normalizeArxivInput(input);
    try { parseArxivUrl(url); } catch {
      setArxivError(url ? "That doesn’t look like an arXiv paper. Paste a link such as https://arxiv.org/abs/2401.12345, or an ID such as 2401.12345." : "Paste an arXiv link or ID to get started.");
      arxivInputRef.current?.focus();
      return;
    }
    // Show the exact link being imported so an identifier is never reinterpreted silently.
    setArxivUrl(url);
    const controller = new AbortController();
    arxivController.current = controller;
    setIsImporting(true);
    setIsExtracting(true);
    setError(null);
    setArxivError(null);
    setNotice(null);
    try {
      const saved = await workspace.importArxiv(url, controller.signal, setArxivProgress);
      controller.signal.throwIfAborted();
      invalidateRequests();
      replaceSelectedFile(null);
      setArtifacts([]);
      setPdfError(null);
      setExtraction({ filename: saved.paper.filename, text: saved.paper.text, status: "success" });
      setArxivProgress(null);
      pendingMainFocus.current = true;
      router.push(paperHref(saved.paper.id));
      setNotice(saved.paper.metadata?.fullTextAvailable ? null : "Only the abstract was available. Upload the PDF for full coverage.");
      // No section is selected, so the course starts at the first unit the outline includes.
      if (!saved.duplicate && !hasTeachableSection(saved.paper)) setError("No section is short enough for question generation. The extracted text is available for reading.");
    } catch (reason) {
      if (controller.signal.aborted) setNotice("Import cancelled.");
      else setArxivError(reason instanceof Error ? reason.message : "The arXiv paper could not be retrieved.");
      // The field holds the link to fix or retry, and its error is read with it.
      arxivInputRef.current?.focus();
    } finally {
      arxivController.current = null;
      setIsImporting(false);
      setArxivProgress(null);
      setIsExtracting(false);
    }
  }

  async function openSavedPaper(paperId: string) {
    if (busy) return;
    setPaperOpening(true);
    setError(null);
    try {
      const loaded = await workspace.openPaper(paperId);
      invalidateRequests();
      replaceSelectedFile(null);
      setExtraction({ filename: loaded.filename, text: loaded.text, status: "success" });
      setNotice(null);
      setPdfError(null);
      if (loaded.hasPdf) {
        try {
          const response = await fetch(`/api/papers/${loaded.id}/pdf`, { cache: "no-store" });
          requireSignedInResponse(response);
          if (!response.ok) throw new Error("Your saved PDF could not be opened. Retry opening this paper; your learning work is available below.");
          replaceSelectedFile(new File([await response.blob()], loaded.filename, { type: "application/pdf" }));
        } catch (pdfLoadError) { setPdfError(pdfLoadError instanceof Error ? pdfLoadError.message : "Your PDF could not be opened."); }
      }
    } catch (openError) { setError(openError instanceof Error ? openError.message : "This paper could not be opened."); }
    finally { setPaperOpening(false); }
  }

  /** Applies an outline change. A selection that is skipped or merged away moves to the row now holding it. */
  function changeOutline(update: (outline: SectionOutline | undefined) => SectionOutline) {
    if (!paper || busy) return;
    const outline = update(progress.outline);
    const sectionId = selectNavigableSectionId(buildSectionOutline(paper.sections, outline), selectedSectionId || null);
    if (sectionId !== selectedSectionId) {
      invalidateRequests();
      setArtifacts([]);
    }
    updateProgress((current) => ({ ...current, outline, sectionId }));
    // On a unit route the URL follows the moved selection and keeps its part. The new URL is marked applied first, so
    // the unit effect treats it as already selected instead of applying it again; a unit check keeps its view here.
    if (view.name === "unit" && sectionId && sectionId !== view.sectionId) {
      appliedUnit.current = JSON.stringify([paper.id, sectionId, view.part]);
      if (view.part === "check") updateSection(sectionId, (current) => ({ ...current, activeView: "questions" }));
      router.replace(unitHref(paper.id, sectionId, view.part ? { part: view.part } : undefined), { scroll: false });
    }
  }

  /** Saves a generated orientation with the paper it was requested for; it is dropped if another paper opened meanwhile. */
  function saveOrientation(orientation: SavedPaperOrientation, paperId: string) {
    updateProgress((current) => ({ ...current, orientation }), paperId);
  }

  function closeOutline() {
    if (progress.outline?.reviewed === false) updateProgress((current) => ({ ...current, outline: markOutlineReviewed(current.outline) }));
    setOutlinePaperId(null);
  }

  function selectSection(sectionId: string) {
    if (busy) return;
    invalidateRequests();
    setArtifacts([]);
    updateProgress((current) => ({ ...current, sectionId }));
    setError(null);
  }

  /**
   * A learner-driven section switch. On a unit route the URL follows (without a part), so a reload or shared link opens
   * the same unit. The new URL is marked applied first, so the switch keeps the current view and any open panel.
   */
  function openSection(sectionId: string) {
    if (busy) return;
    selectSection(sectionId);
    if (view.name === "unit" && paper) {
      appliedUnit.current = JSON.stringify([paper.id, sectionId, null]);
      router.replace(unitHref(paper.id, sectionId), { scroll: false });
    }
  }

  useEffect(() => {
    if (!historyKey || !selectedPaperId || !selectedSectionId) return;
    let cancelled = false;
    const query = new URLSearchParams({ paperId: selectedPaperId, sectionId: selectedSectionId });
    async function load() {
      try {
        const [guides, questions] = await Promise.all([
          fetch(`/api/guides?${query}`, { cache: "no-store" }).then(readApiResponse).then((result) => GenerationHistorySchema.parse(result)),
          fetch(`/api/questions?${query}`, { cache: "no-store" }).then(readApiResponse).then((result) => GenerationHistorySchema.parse(result)),
        ]);
        const listed = [...guides.artifacts, ...questions.artifacts];
        const missing = [sectionProgress.guideId, sectionProgress.questionSetId].filter((value): value is string => Boolean(value && !listed.some(({ id }) => id === value)));
        // The selected guide and question set, when older than the listed 50, are fetched together (T0126).
        const older = await Promise.all(missing.map(async (artifactId) => {
          const path = artifactId === sectionProgress.guideId ? "guides" : "questions";
          return GenerationHistorySchema.parse(await readApiResponse(await fetch(`/api/${path}?${query}&artifactId=${artifactId}`, { cache: "no-store" }))).artifacts;
        }));
        const all = [...listed, ...older.flat()];
        if (cancelled) return;
        setArtifacts(all);
        setOlderGuides(guides.nextBeforeVersion);
        setOlderQuestions(questions.nextBeforeVersion);
        setHistoryStatus({ key: historyKey, error: null });
      } catch (loadError) {
        if (!cancelled) setHistoryStatus({ key: historyKey, error: loadError instanceof Error ? loadError.message : "Saved guides and questions could not be loaded." });
      }
    }
    void load();
    return () => { cancelled = true; };
  }, [historyKey, selectedPaperId, selectedSectionId, sectionProgress.guideId, sectionProgress.questionSetId]);

  /**
   * T0086: brings older saved answers up to what the course counts (see hydrateSectionAnswers). Stamping needs the
   * selected section's loaded question set; completed challenges come from the saved attempts, for every section.
   * Null when nothing changes.
   */
  function hydratedSections(sections: WorkspaceProgress["sections"], questionIds: readonly string[] | null): WorkspaceProgress["sections"] | null {
    let changed = false;
    const next = Object.fromEntries(Object.entries(sections).map(([sectionId, section]) => {
      const hydrated = hydrateSectionAnswers(section, sectionId === selectedSectionId ? questionIds : null, savedAttempts);
      if (hydrated) changed = true;
      return [sectionId, hydrated ?? section];
    }));
    return changed ? next : null;
  }
  // Writes only when something changes, to the paper it was worked out for. The write makes the next pass find nothing
  // to change (stamped answers are skipped, an equal re-grade is not copied again), so it never loops.
  // T0088: Results covers every saved paper, so while it is open it fetches the rest of the paper list, one page at a
  // time; an error stops it (the page shows the error and a retry), so it cannot loop.
  const resultsWantsMorePapers = view.name === "results" && workspace.nextCursor !== null && !workspace.libraryLoading && workspace.libraryError === null;
  const loadNextLibraryPage = useEffectEvent(() => {
    if (workspace.nextCursor !== null) void workspace.refreshLibrary(workspace.nextCursor);
  });
  useEffect(() => {
    if (resultsWantsMorePapers) loadNextLibraryPage();
  }, [resultsWantsMorePapers, workspace.nextCursor]);

  const hydrateAnswers = useEffectEvent(() => {
    if (!paper) return;
    const questionIds = questionSet?.questions.map(({ id: questionId }) => questionId) ?? null;
    if (!hydratedSections(progress.sections, questionIds)) return;
    updateProgress((current) => {
      const sections = hydratedSections(current.sections, questionIds);
      return sections ? { ...current, sections } : current;
    }, paper.id);
  });
  useEffect(() => { hydrateAnswers(); }, [paper?.id, progress.sections, questionArtifact?.id, savedAttempts]);

  async function loadOlderVersions(kind: "guide" | "questions") {
    const beforeVersion = kind === "guide" ? olderGuides : olderQuestions;
    // The button is aria-disabled (still focusable) while the workspace is busy.
    if (!paper || !selectedSection || !beforeVersion || busy) return;
    const session = gradingSession.current;
    try {
      const query = new URLSearchParams({ paperId: paper.id, sectionId: selectedSection.id, beforeVersion: String(beforeVersion) });
      const history = GenerationHistorySchema.parse(await readApiResponse(await fetch(`/api/${kind === "guide" ? "guides" : "questions"}?${query}`, { cache: "no-store" })));
      if (session !== gradingSession.current) return;
      setArtifacts((current) => [...current, ...history.artifacts.filter((item) => !current.some(({ id }) => id === item.id))]);
      if (kind === "guide") setOlderGuides(history.nextBeforeVersion); else setOlderQuestions(history.nextBeforeVersion);
    } catch (loadError) { setHistoryStatus((current) => ({ ...current, error: loadError instanceof Error ? loadError.message : "Older versions could not be loaded." })); }
  }

  async function generate(kind: "guide" | "questions", regenerate = false) {
    const targetPaper = paper;
    const targetSection = selectedSection;
    if (!targetPaper || !targetSection || !workspace.userId || busy || historyLoading) return;
    if (regenerate && !window.confirm(`Create a new ${kind === "guide" ? "lesson" : "checkpoint"} version? This uses your AI allowance. Existing versions and answers stay saved.`)) return;
    const requests = kind === "guide" ? guideGenerationRequest : questionGenerationRequest;
    const request = ++requests.current;
    const setGenerating = kind === "guide" ? setIsGeneratingGuide : setIsGenerating;
    const key = generationRecoveryKey(workspace.userId, targetPaper.id, targetSection.id, kind);
    let operation = pendingOperations.current.get(key) ?? null;
    if (!operation) { try { operation = readPendingGeneration(localStorage.getItem(key)); } catch { /* In-memory recovery is still available. */ } }
    if (!operation || regenerate) operation = { requestId: crypto.randomUUID(), regenerate };
    pendingOperations.current.set(key, operation);
    try { localStorage.setItem(key, JSON.stringify(operation)); } catch { setNotice("Keep this tab open until generation finishes."); }
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const stop = new AbortController();
    generationStop.current = stop;
    const signals = generationRequestSignal(stop.signal, GENERATION_TIMEOUT_MS[kind]);
    setGenerating(true);
    setStoppedGeneration(null);
    setGuideError(null);
    setQuestionError(null);
    setGenerationErrorFinal(false);
    try {
      const response = await fetch(`/api/${kind === "guide" ? "guides" : "questions"}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paperId: targetPaper.id, sectionId: targetSection.id, ...operation }),
        signal: signals.signal,
      });
      requireSignedInResponse(response);
      const result: unknown = await response.json();
      if (request !== requests.current) return;
      if (!response.ok) {
        const recoveryToken = typeof result === "object" && result !== null && "recoveryToken" in result && typeof result.recoveryToken === "string" ? result.recoveryToken : undefined;
        const code = typeof result === "object" && result !== null && "code" in result && typeof result.code === "string" ? result.code : undefined;
        if (recoveryToken) {
          operation = { ...operation, recoveryToken };
          pendingOperations.current.set(key, operation);
          try { localStorage.setItem(key, JSON.stringify(operation)); } catch { /* Token is retained in memory for save retry. */ }
        } else if (!shouldRetainPendingGeneration({ code, hasRecoveryToken: false })) {
          // The server recorded this request as failed; the next attempt must use a fresh request ID.
          pendingOperations.current.delete(key);
          try { localStorage.removeItem(key); } catch { /* Nothing else to clear. */ }
        }
        throw Object.assign(new Error(typeof result === "object" && result !== null && "error" in result && typeof result.error === "string" ? result.error : "Generation could not finish. Retry the same request to recover saved work."), { code });
      }
      const saved = GenerationResponseSchema.parse(result);
      pendingOperations.current.delete(key);
      try { localStorage.removeItem(key); } catch { /* The server also recognizes the completed request. */ }
      setArtifacts((current) => [saved.artifact, ...current.filter(({ id }) => id !== saved.artifact.id)]);
      updateSection(targetSection.id, (current) => kind === "guide"
        ? { ...current, guideId: saved.artifact.id, activeView: "guide", stage: current.stage === "PREVIEW" ? "READING" : current.stage }
        : { ...current, questionSetId: saved.artifact.id, activeView: "questions", questionIndex: 0, stage: "CHECKPOINT" });
      setNotice(null);
    } catch (generationError) {
      if (request !== requests.current) return;
      // A stop or timeout keeps the pending request ID, so starting again picks up a result the server finished.
      const failure = classifyGenerationFailure(generationError, { stop: stop.signal, deadline: signals.deadline }, kind, "Generation could not finish. Retry to recover your result.");
      if (failure.kind === "stopped") {
        stoppedGenerationTrigger.current = trigger;
        setStoppedGeneration({ kind, regenerate });
      } else {
        setGenerationErrorFinal(generationError instanceof Error && "code" in generationError && generationError.code === "SECTION_NOT_SUITABLE");
        if (kind === "guide") setGuideError(failure.message); else setQuestionError(failure.message);
      }
    } finally {
      if (generationStop.current === stop) generationStop.current = null;
      notifyAiUsageChanged();
      if (request === requests.current) { pendingGenerationFocus.current = true; setGenerating(false); }
    }
  }

  /** Stops the running lesson or question request; the workspace returns to how it was before it started. */
  function stopGeneration() {
    generationStop.current?.abort();
  }

  function handleGuideGeneration() { return generate("guide"); }
  function handleQuestionGeneration() { return generate("questions"); }
  function openUnitApply(finishedReading = false) {
    if (!guideArtifact || !unitFlowEnabled) return;
    updateSection(selectedSectionId, (current) => {
      const previous = current.beginner?.[guideArtifact.id] ?? emptyBeginnerProgress(guide?.beginner?.backgroundTopics?.length ?? 0);
      return { ...current, activeView: "questions", stage: current.stage === "PREVIEW" || current.stage === "READING" ? "CHECKPOINT" : current.stage, beginner: { ...current.beginner, [guideArtifact.id]: { ...previous, ...(finishedReading ? { reachedRecap: true as const } : {}), unitStep: "apply" } } };
    });
    if (paper) router.replace(unitHref(paper.id, selectedSectionId, { part: "check" }));
    if (!questionSet) void handleQuestionGeneration();
  }
  function selectUnitStep(step: "background" | "vocabulary" | "reading" | "apply" | "feedback") {
    if (step === "apply" || step === "feedback") { openUnitApply(); return; }
    if (!guideArtifact || !unitFlowEnabled) return;
    updateSection(selectedSectionId, (current) => {
      const previous = current.beginner?.[guideArtifact.id] ?? emptyBeginnerProgress(guide?.beginner?.backgroundTopics?.length ?? 0);
      return { ...current, activeView: "guide", beginner: { ...current.beginner, [guideArtifact.id]: { ...previous, unitStep: step } } };
    });
    if (paper) router.replace(unitHref(paper.id, selectedSectionId, { part: "lesson" }));
  }
  function startAnotherPaper() {
    if (view.name === "home") {
      arxivInputRef.current?.scrollIntoView({ block: "center" });
      arxivInputRef.current?.focus({ preventScroll: true });
    } else {
      pendingExploreFocus.current = true;
      router.push("/dashboard");
    }
  }
  function resumeLearning() {
    learningPanelRef.current?.scrollIntoView({ block: "start" });
    learningPanelRef.current?.focus({ preventScroll: true });
  }

  // Opening /dashboard/papers/[id] loads that paper once the workspace is idle; each URL is requested at most once
  // per visit so a failed open is not retried in a loop.
  const routePaperId = view.name === "paper" || view.name === "unit" ? view.paperId : null;
  const requestedPaper = useRef<string | null>(null);
  const pendingExploreFocus = useRef(false);
  const openRoutePaper = useEffectEvent((paperId: string) => {
    if (paper?.id === paperId || busy || requestedPaper.current === paperId) return;
    requestedPaper.current = paperId;
    void openSavedPaper(paperId);
  });
  useEffect(() => {
    if (routePaperId) openRoutePaper(routePaperId);
    else requestedPaper.current = null;
  }, [routePaperId, paper?.id, busy]);

  // A unit URL selects its section once the paper is open and idle, the way the outline would: a merged, unmerged or
  // skipped id moves to the row now holding it and the URL is corrected. Each (paper, section, part) URL applies once,
  // and the corrected URL is marked applied up front, so the selection and the URL never chase each other.
  // Applying a URL also sets what it opens: "lesson" the lesson view, "check" the checkpoint, "test" the Paper test
  // (the synthesis panel); any other URL closes a synthesis, orientation or reopened outline left open from earlier.
  // A part-less URL keeps the saved view. An unreviewed outline still shows first, since it comes from progress.
  const unitView = view.name === "unit" ? view : null;
  const unitKey = unitView ? JSON.stringify([unitView.paperId, unitView.sectionId, unitView.part]) : null;
  const appliedUnit = useRef<string | null>(null);
  const applyUnit = useEffectEvent((key: string) => {
    const unit = unitView;
    if (!unit || !paper || paper.id !== unit.paperId || busy || historyLoading || appliedUnit.current === key) return;
    appliedUnit.current = key;
    const resolved = selectNavigableSectionId(buildSectionOutline(paper.sections, progress.outline), unit.sectionId);
    if (!resolved) return;
    if (resolved !== selectedSectionId) selectSection(resolved);
    if (resolved !== unit.sectionId) {
      appliedUnit.current = JSON.stringify([unit.paperId, resolved, unit.part]);
      router.replace(unitHref(paper.id, resolved, unit.part ? { part: unit.part } : undefined), { scroll: false });
    }
    setOutlinePaperId(null);
    setOrientationPaperId(null);
    setSynthesisPaperId(unit.part === "test" ? paper.id : null);
    const activeView = unit.part === "check" ? "questions" : unit.part === "lesson" ? "guide" : null;
    // Written only when it changes, so following a lesson link to a lesson already open saves nothing.
    if (activeView && (progress.sections[resolved] ?? emptySectionProgress()).activeView !== activeView) {
      updateSection(resolved, (current) => ({ ...current, activeView }));
    }
  });
  useEffect(() => {
    if (unitKey) applyUnit(unitKey);
    else appliedUnit.current = null;
  }, [unitKey, paper?.id, busy, historyLoading]);
  useEffect(() => {
    if (view.name !== "home" || !pendingExploreFocus.current) return;
    pendingExploreFocus.current = false;
    arxivInputRef.current?.focus();
  }, [view.name]);
  // An import that opens its paper leaves the home page, so focus goes to the page it opened.
  useEffect(() => {
    if (view.name === "home" || !pendingMainFocus.current) return;
    pendingMainFocus.current = false;
    if (focusDropped()) mainRef.current?.focus({ preventScroll: true });
  }, [view.name]);
  // A finished lesson or question request replaces its start card: focus goes to the error's Retry or the new content.
  // A stopped one goes back to the control that started it while that is still shown (Stop itself is removed).
  useEffect(() => {
    if (isGenerating || isGeneratingGuide || !pendingGenerationFocus.current) return;
    pendingGenerationFocus.current = false;
    const trigger = stoppedGenerationTrigger.current;
    stoppedGenerationTrigger.current = null;
    if (!focusDropped()) return;
    if (trigger?.isConnected && trigger.checkVisibility()) { trigger.focus(); return; }
    const panel = learningPanelRef.current;
    (panel?.querySelector<HTMLElement>("[data-generation-error] button") ?? panel)?.focus();
  }, [isGenerating, isGeneratingGuide]);

  const activityCalendar = buildActivityCalendar(savedAttempts, new Date(), ACTIVITY_DISPLAY_WEEKS);
  const rawTitle = paper?.metadata?.title ?? paper?.filename ?? selectedFile?.name ?? null;
  const paperTitle = rawTitle === null ? null : plainTitle(rawTitle);
  // F150: the browser tab names the open paper and unit. Until the paper opens, the route's own title shows.
  const openPaperView = (view.name === "paper" || view.name === "unit") && paper?.id === view.paperId;
  const unitTitle = view.name === "unit" && selectedSection ? `${plainTitle(selectedSection.title)} | ` : "";
  const documentTitle = openPaperView && paperTitle ? `${unitTitle}${paperTitle} | HUGRPT` : null;
  useEffect(() => {
    if (!documentTitle) return;
    const apply = () => { if (document.title !== documentTitle) document.title = documentTitle; };
    apply();
    // Next streams in the route's static title ("Unit | HUGRPT") after the page commits, so set ours again when it does.
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [documentTitle]);
  const saveProblem = workspace.saveStatus === "failed" || workspace.saveStatus === "conflict";
  const saveLabel = workspace.saveStatus === "saved" ? "All changes saved" : workspace.saveStatus === "saving" ? "Saving your progress…" : workspace.saveStatus === "conflict" ? "Conflicting saved versions" : workspace.saveStatus === "failed" ? "Save failed" : "";

  function renderNotices() {
    return <>
      {notice && <p className={styles.saveNotice} role="status">{notice}</p>}
      {workspace.recoveryWarning && <p role="alert" className={styles.error}>{workspace.recoveryWarning}</p>}
      {pdfError && <p className={styles.error} role="alert">{pdfError}</p>}
      {error && <p id={errorId} className={styles.error} role="alert">{error}</p>}
    </>;
  }

  /** Opens an arXiv paper in the research workspace, which answers questions about it instead of teaching it. */
  async function openResearchPaper(input = arxivUrl) {
    if (busy || researchController.current) return;
    const value = input.trim();
    if (!value) { setArxivError("Paste an arXiv link or ID to get started."); arxivInputRef.current?.focus(); return; }
    const controller = new AbortController();
    researchController.current = controller;
    setArxivUrl(value);
    setIsOpeningResearch(true);
    setArxivError(null);
    setNotice(null);
    try {
      const resolved = await resolveResearchPaper(value, controller.signal, () => undefined);
      if ("error" in resolved) { setArxivError(resolved.error); arxivInputRef.current?.focus(); }
      else { setArxivUrl(""); router.push(researchPaperHref(resolved.paperVersionId)); }
    } catch (reason) {
      if (controller.signal.aborted) setNotice("Stopped waiting for arXiv.");
      else setArxivError(reason instanceof ResearchRequestError ? reason.message : "The server could not be reached. Check your connection and try again.");
    } finally {
      researchController.current = null;
      setIsOpeningResearch(false);
    }
  }

  function renderHome() {
    const arxivStatus = arxivProgress ? ARXIV_PROGRESS[arxivProgress] : "Retrieving the paper from arXiv…";
    const asking = homeMode === "ask" && researchEnabled;
    const working = isImporting || isExtracting || isOpeningResearch;
    const send = (input?: string) => {
      if (selectedFile && !paper && input === undefined) void handleExtraction();
      else if (asking) void openResearchPaper(input);
      else void handleArxivImport(input);
    };
    const stop = isOpeningResearch ? () => researchController.current?.abort() : isImporting && arxivProgress !== "saving" ? () => arxivController.current?.abort() : undefined;
    const attachedFile = selectedFile && !paper ? selectedFile : null;
    const statusText = isOpeningResearch ? "Finding the paper on arXiv…" : isImporting ? arxivStatus : isExtracting && selectedFile ? "Extracting text…" : "";
    return (
      <div className={styles.home}>
        <section id="explore-paper" tabIndex={-1} className={styles.homePrompt} aria-labelledby={`${id}-home-heading`}>
          <h1 id={`${id}-home-heading`}>Which paper are you reading?</h1>
          {working && <ToolRow state="running" name={isExtracting && !isImporting ? "Read PDF" : "Fetch paper"} arg={isExtracting && !isImporting ? selectedFile?.name : arxivUrl} result={<span aria-hidden="true">{statusText}</span>} />}
          <Composer
            id={`${id}-arxiv-url`}
            inputRef={arxivInputRef}
            label="arXiv link or ID"
            value={arxivUrl}
            onChange={(value) => { setArxivUrl(value.replace(/\n/g, " ")); setArxivError(null); }}
            onSubmit={() => send()}
            placeholder={attachedFile ? "Send to read this PDF" : "Paste an arXiv link or ID, such as 1706.03762"}
            sendLabel={attachedFile ? extraction?.status === "success" ? "Retry saving paper" : "Extract and save paper" : asking ? "Open paper for questions" : "Start learning this paper"}
            maxLength={500}
            inputMode="url"
            busy={working}
            onStop={stop}
            canSend={!busy && (attachedFile !== null || arxivUrl.trim().length > 0)}
            readOnly={working}
            describedBy={arxivError ? `${id}-arxiv-error` : descriptionId}
            invalid={arxivError !== null}
            attached={<div id={selectionId} role="status" className={attachedFile ? hx.attached : styles.visuallyHidden}>
              {attachedFile && <>
                <p className={hx.attachedName}>{attachedFile.name} <span>{formatFileSize(attachedFile.size)}</span></p>
                <button type="button" className={hx.link} disabled={busy} onClick={() => { replaceSelectedFile(null); setExtraction(null); }}>Remove</button>
              </>}
            </div>}
            controls={<>
              <span className={styles.attachControl}>
                <input id={fileInputId} type="file" accept=".pdf,application/pdf" className={styles.fileInput} aria-label="Attach a PDF" aria-invalid={error ? true : undefined} aria-describedby={describedBy} onChange={(event) => void handleSelection(event)} disabled={busy} />
                <label htmlFor={fileInputId} className={hx.chip}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>PDF</label>
              </span>
              {researchEnabled && <span role="group" aria-label="What to do with the paper" className={hx.controlsStart}>
                <button type="button" className={hx.chip} aria-pressed={!asking} disabled={working} onClick={() => setHomeMode("learn")}>Teach me</button>
                <button type="button" className={hx.chip} aria-pressed={asking} disabled={working || attachedFile !== null} onClick={() => setHomeMode("ask")}>Answer questions</button>
              </span>}
            </>}
          />
          {arxivError && <p id={`${id}-arxiv-error`} className={hx.dockAlert} role="alert">{arxivError}</p>}
          {/* Stays mounted so each import or extraction step is announced; the tool row is the visible copy. */}
          <p role="status" className={styles.visuallyHidden}>{statusText}</p>
          {attachedFile && <label className={styles.pdfOptIn}><input type="checkbox" checked={storeOriginal} disabled={busy} onChange={(event) => setStoreOriginal(event.currentTarget.checked)} />Also save the original PDF (up to 20 MB)</label>}
          {paper && selectedFile && storeOriginal && !paper.hasPdf && <button type="button" className={hx.quiet} disabled={busy} onClick={() => void saveOriginalPdf(paper, selectedFile)}>{pdfSaving ? "Saving original PDF…" : "Save original PDF"}</button>}
          {attachedFile && extraction && extraction.status !== "success" && <p className={hx.dockAlert} role="alert">{extraction.error.message}</p>}
          {!working && !attachedFile && !workspace.libraryLoading && workspace.papers.length === 0 && (
            <div className={hx.suggestions} role="group" aria-label="Papers to start with">
              {STARTER_PAPERS.map(({ arxivId, title }) => (
                <button key={arxivId} type="button" className={hx.suggestion} disabled={busy} onClick={() => send(arxivId)}>{title}</button>
              ))}
            </div>
          )}
          <p id={descriptionId} className={hx.dockNote}>
            {asking ? "Every answer cites the passage it comes from. " : "You learn one section at a time, then answer questions graded against the paper. "}Use only public papers: their text and your answers go to Google Gemini. <Link href="/data-handling" target="_blank" rel="noopener noreferrer">Data handling</Link>
          </p>
        </section>
        <RecheckHomePrompt papers={libraryPapers} />
        <ContinueLearning papers={workspace.papers} attempts={savedAttempts} attemptsReady={!attemptsLoading && !attemptsError} />
        {workspace.papers.length > 0 && <ActivityTracker calendar={activityCalendar} loading={attemptsLoading} error={attemptsError} headingId="home-activity-heading" />}
      </div>
    );
  }

  /** While the paper the URL names is opening (or an old section link is still being redirected). */
  function renderPaperStatus() {
    return (
      <section aria-label="Paper">
        {/* Announced by the workspace status region, which stays mounted; this is the visible copy. */}
        {paperOpening || (!error && !workspace.libraryError) ? <p aria-hidden="true" className={`${styles.pageStatus} ${styles.working}`}>{PAPER_OPENING}</p> : null}
        {!paperOpening && (error || workspace.libraryError) && <Link className={styles.textButton} href="/dashboard/papers">Back to your library</Link>}
      </section>
    );
  }

  function renderCourse(paperId: string) {
    // An old `?section=` or `?question=` link is redirected to its unit by useLessonLink; the course never flashes first.
    const legacyLinkPending = searchParams.has("section") || searchParams.has("question");
    if (paper?.id !== paperId || !course || legacyLinkPending) return renderPaperStatus();
    const paperTestSectionId = selectedSectionId || course.units[0]?.sectionId;
    return <CoursePage
      paperId={paper.id}
      title={paperTitle ?? "Untitled paper"}
      detail={paperDisplayName(paper.filename).detail}
      orientation={progress.orientation}
      outlineReviewed={progress.outline?.reviewed !== false}
      course={course}
      // The Paper test opens the synthesis over the learner's current unit, so their selected section stays put.
      paperTestHref={paperTestSectionId ? unitHref(paper.id, paperTestSectionId, { part: "test" }) : null}
      recheckDue={recheck.kind === "due"}
    />;
  }

  /** The unit as one session: a bar, the thread with its composer, and the panel beside it. */
  function renderPaper(paperId: string) {
    if (paper?.id !== paperId) return renderPaperStatus();
    const blocked = busy || historyLoading || undefined;
    const panelTabs: PanelTab<PanelName>[] = [
      ...(selectedSection ? [{ name: "passage" as const, label: "Passage", content: <PassagePane key={selectedSection.id} section={selectedSection} passageRef={passageRef} /> }] : []),
      { name: "original", label: pdfUrl ? "PDF" : "Original", content: <>
        {pdfUrl && <a className={styles.openPdf} href={pdfUrl} target="_blank" rel="noopener noreferrer">Open original PDF</a>}
        {pdfUrl && selectedFile ? <PdfViewer key={pdfUrl} file={selectedFile} pageNumber={progress.pdfPage} onPageChange={(pdfPage) => updateProgress((current) => ({ ...current, pdfPage }))} figureAsk={figureAsk} /> : selectedSection ? <div className={styles.sourceText}><h3>{selectedSection.title}</h3><pre className={styles.extractedText}>{selectedSection.content}</pre></div> : <p className={styles.emptyViewer}>The paper’s text or PDF pages will appear here once you add a paper.</p>}
      </> },
      { name: "outline", label: "Outline", content: <PaperDetailsPanel
        paper={paper}
        sectionLabel={selectedSection ? `${selectedSection.title}, ${sectionIndex + 1} of ${sections.length}` : null}
        stageLabel={selectedSection ? STAGE_LABELS[stage] : null}
        results={paperResults}
        attemptsLoading={attemptsLoading}
        attemptsError={attemptsError}
        pdfUrl={pdfUrl}
        onResume={resumeLearning}
        sectionMap={learningReady ? {
          sections,
          currentIndex: sectionIndex,
          stages: Object.fromEntries(sections.map(({ id: sectionId }) => [sectionId, progress.sections[sectionId]?.stage])),
          onSelect: openSection,
          disabled: busy || historyLoading,
        } : undefined}
      /> },
    ];
    const synthesisLabel = progress.synthesis?.completedAt ? "Done" : synthesisStarted ? "Started" : synthesisGate.unlocked ? "Ready" : `${synthesisGate.completed} of ${synthesisGate.total} units`;
    // What the thread shows instead of a unit, if anything.
    const panelTitle = synthesisOpen ? "Paper test" : orientationOpen ? "Before you read" : outlineOpen ? "Outline" : null;
    return (
      <div ref={paperLayoutRef} className={styles.unitView}>
        <SessionBar parent={{ href: paperHref(paperId), label: paperTitle ?? "Untitled paper" }} title={<>
          <h1 className={styles.visuallyHidden}>{panelTitle ?? (selectedSection ? `Unit ${sectionIndex + 1}: ${selectedSection.title}` : paperTitle ?? "Untitled paper")}</h1>
          {panelTitle ? <p className={barStyles.title}>{panelTitle}</p> : learningReady ? <div className={barStyles.unitSelect}>
            <label className={styles.visuallyHidden} htmlFor={`${id}-unit`}>Unit</label>
            <select id={`${id}-unit`} disabled={busy || historyLoading} {...sectionSelect}>
              {sections.map((section) => <option key={section.id} value={section.id}>{section.title}</option>)}
            </select>
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3" /></svg>
          </div> : <p className={barStyles.title}>{paperTitle ?? "Untitled paper"}</p>}
        </>}>
          {/* One status region that stays mounted carries the full label; the short copy is for the eye. */}
          <span role="status" className={styles.visuallyHidden}>{saveLabel}</span>
          {!saveProblem && saveLabel && <span className={barStyles.saved} aria-hidden="true" title={saveLabel}>{workspace.saveStatus === "saving" ? "saving…" : "saved"}</span>}
          {learningReady && !panelOpen && !unitFlowEnabled && (guide || questionSet) && <div className={barStyles.modes} role="group" aria-label="Learning mode">
            <button type="button" aria-pressed={activeView === "guide"} onClick={() => changeMode("guide")}>Lesson</button>
            <button type="button" aria-pressed={activeView === "questions"} onClick={() => changeMode("questions")}>Checkpoint</button>
          </div>}
          {!panelOpen && <PanelToggle open={panelName !== null} controls={`${id}-panel`} onToggle={() => setPanelChoice(panelName === null ? lastPanel : null)} />}
          <SessionMenu label="Paper options">
            <Link className={barStyles.item} data-menu-item="" href={paperHref(paper.id)}>Course overview</Link>
            <Link className={barStyles.item} data-menu-item="" href={paperSummaryHref(paper.id)}>Summary</Link>
            {learningReady && <>
              <button type="button" className={barStyles.item} data-menu-item="" disabled={busy || historyLoading} onClick={() => { setOutlinePaperId(null); closeSynthesis(); setOrientationPaperId(paper.id); }}>Before you read</button>
              <button type="button" className={barStyles.item} data-menu-item="" disabled={busy || historyLoading} onClick={() => { closeSynthesis(); setOrientationPaperId(null); setOutlinePaperId(paper.id); }}>Edit outline</button>
              <button type="button" className={barStyles.item} data-menu-item="" disabled={busy || historyLoading} onClick={openSynthesis}>Paper test<small>{synthesisLabel}</small></button>
              {!panelOpen && <div className={barStyles.menuGroup}>
                <p className={barStyles.menuNote}>A new version uses your AI allowance. Older versions and answers stay saved.</p>
                {artifacts.some((item) => item.kind === "guide") && <label className={barStyles.field}>Lesson version<select aria-label="Saved lesson version" disabled={busy || historyLoading} {...guideVersionSelect}><option value="" disabled>Choose a saved lesson</option>{artifacts.filter((item) => item.kind === "guide").sort((a,b) => b.version - a.version).map((item) => <option key={item.id} value={item.id}>Version {item.version}, {new Date(item.createdAt).toLocaleString()}</option>)}</select></label>}
                {artifacts.some((item) => item.kind === "questions") && <label className={barStyles.field}>Questions version<select aria-label="Saved checkpoint version" disabled={busy || historyLoading} {...questionVersionSelect}><option value="" disabled>Choose saved questions</option>{artifacts.filter((item) => item.kind === "questions").sort((a,b) => b.version - a.version).map((item) => <option key={item.id} value={item.id}>Version {item.version}, {new Date(item.createdAt).toLocaleString()}</option>)}</select></label>}
                {olderGuides && <button type="button" className={barStyles.item} aria-disabled={busy || undefined} onClick={() => void loadOlderVersions("guide")}>Load older lesson versions</button>}
                {olderQuestions && <button type="button" className={barStyles.item} aria-disabled={busy || undefined} onClick={() => void loadOlderVersions("questions")}>Load older question versions</button>}
                <button type="button" className={barStyles.item} data-menu-item="" aria-disabled={blocked} onClick={() => void generate("guide", true)}>New lesson version</button>
                {(guide || questionSet || paper.metadata?.arxivId) && <button type="button" className={barStyles.item} data-menu-item="" aria-disabled={blocked} onClick={() => void generate("questions", true)}>New questions</button>}
              </div>}
            </>}
            <div className={barStyles.menuGroup}>
              <button type="button" className={`${barStyles.item} ${barStyles.danger}`} data-menu-item="" disabled={busy || deletingPaper} onClick={() => void deleteOpenPaper(paper.id, paperTitle ?? "this paper")}>{deletingPaper ? "Deleting…" : "Delete paper"}</button>
            </div>
          </SessionMenu>
        </SessionBar>
        {/* Stays mounted so a lesson or question request is announced when it starts; the tool rows are the visible copy. */}
        <p role="status" className={styles.visuallyHidden}>{isGeneratingGuide ? GUIDE_THINKING : isGenerating ? QUESTIONS_THINKING : stoppedGeneration ? stoppedMessage(stoppedGeneration.kind, stoppedGeneration.regenerate) : ""}</p>
        <div className={styles.unitNotices}>
        {renderNotices()}
        {paperDeleteError && <p role="alert" className={styles.error}>{paperDeleteError}</p>}
        {paper && (saveProblem || workspace.saveError) && (
          <div className={styles.saveProblem}>
            {saveLabel && <strong>{saveLabel}</strong>}
            {workspace.saveError && <p role="alert">{workspace.saveError}</p>}
            {workspace.saveStatus === "failed" && <button type="button" className={styles.retryGrade} onClick={() => void workspace.flush()}>Retry saving progress</button>}
            {workspace.saveStatus === "conflict" && <div className={styles.versionActions}><button type="button" className={styles.retryGrade} onClick={() => { if (window.confirm("Discard this browser’s unsaved draft and load the saved version?")) void workspace.resolveConflict(false).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "The saved version could not be loaded.")); }}>Load saved version</button><button type="button" className={styles.retryGrade} onClick={() => { if (window.confirm("Replace the other device’s saved progress with this browser’s draft?")) void workspace.resolveConflict(true).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Your draft could not be saved.")); }}>Keep this draft</button></div>}
          </div>
        )}
        {paper.metadata?.warnings.map((warning) => <p key={warning} className={styles.paperWarning} role="status">{warning}</p>)}
        </div>
        <ContentFlagsProvider paperId={paper.id} sectionId={selectedSection?.id ?? null}>
          <SessionBody id={`${id}-panel`} wide={wideLayout} tabs={panelTabs} active={panelName} onSelect={setPanelChoice} onClose={() => setPanelChoice(null)} storageKey="hugrpt-session-panel">
            <section ref={learningPanelRef} tabIndex={-1} id="learning-panel" className={styles.unitThread} aria-label="Learning">
              {synthesisOpen && !recheckPending && !recheckResultOpen ? <PaperSynthesis
                  key={paper.id}
                  paperId={paper.id}
                  synthesis={progress.synthesis}
                  unlock={synthesisGate}
                  onChange={updateSynthesis}
                  ensureSaved={workspace.flush}
                  onClose={closeSynthesis}
                /> : !extraction || extraction.status !== "success" || sections.length === 0 || panelOpen ? <div className={hx.session}><div className={hx.scroller}><div className={hx.column}>
                {extraction && extraction.status !== "success" && <p className={styles.extractionError} role="alert">{extraction.error.message}</p>}
                {extraction?.status === "success" && <>
                {paper && (orientationOpen || (outlineOpen && progress.outline?.reviewed === false)) && <PaperOrientationCard
                  key={paper.id}
                  paperId={paper.id}
                  orientation={progress.orientation}
                  onSave={saveOrientation}
                  onClose={orientationOpen ? () => setOrientationPaperId(null) : undefined}
                  disabled={busy}
                />}
                {paper && outlineOpen && <SectionOutlinePanel
                  entries={outlineEntries}
                  warning={detectBadSplit(paper.sections)}
                  isPdfUpload={!paper.metadata?.arxivId}
                  reviewed={progress.outline?.reviewed !== false}
                  disabled={busy}
                  onSkip={(entryId, skip) => changeOutline((outline) => setOutlineEntrySkipped(paper.sections, outline, entryId, skip))}
                  onMerge={(entryId) => changeOutline((outline) => mergeOutlineEntryIntoPrevious(paper.sections, outline, entryId))}
                  onUnmerge={(entryId) => changeOutline((outline) => unmergeOutlineEntry(paper.sections, outline, entryId))}
                  onDone={closeOutline}
                  onImportArxiv={startAnotherPaper}
                />}
                {paper && synthesisOpen && (recheckPending || recheckResultOpen) && renderRecheck(paper.id, closeSynthesis)}
                </>}
              </div></div></div> : selectedSection && renderThread(paper, selectedSection)}
            </section>
          </SessionBody>
        </ContentFlagsProvider>
      </div>
    );
  }

  /** The thread itself: what was opened and prepared, the lesson so far, then the questions and your graded answers. */
  function renderThread(paper: PaperWorkspace, section: SelectedSection) {
    const blocked = busy || historyLoading || undefined;
    const total = questionSet?.questions.length ?? 0;
    const generating = isGeneratingGuide || isGenerating;
    const lesson = guide?.beginner ?? null;
    const showsQuestions = questionsShown && questionSet !== null && questionArtifact !== undefined;
    const showsLesson = unitFlowEnabled || activeView === "guide";
    const askMe = unitFlowEnabled ? "I’ve read it. Ask me about it" : "Start the checkpoint";
    const opening = <>
      <ToolRow state="done" name="Open unit" arg={`${sectionIndex + 1} of ${sections.length}, ${section.title}`} result={`${section.content.trim().split(/\s+/).length.toLocaleString("en-US")} words`} />
      {historyLoading && <ToolRow state="running" name="Load saved work" result={HISTORY_LOADING} />}
      {historyError && <div role="alert"><ToolRow state="failed" name="Load saved work" result={`${historyError} Reopen this paper to retry loading saved versions.`} /></div>}
      {guide && <ToolRow state="done" name="Prepare lesson" arg={guideArtifact ? `version ${guideArtifact.version}` : undefined} result={lesson ? lessonContents(lesson) : "Older reading guide"} />}
    </>;
    const changeLesson = (update: (current: BeginnerProgress) => BeginnerProgress) => {
      if (guideArtifact) updateSection(selectedSectionId, (current) => ({ ...current, beginner: { ...current.beginner, [guideArtifact.id]: update(current.beginner?.[guideArtifact.id] ?? emptyBeginnerProgress(lesson?.version === 2 ? lesson.backgroundTopics?.length ?? 0 : undefined)) } }));
    };

    const parts: ThreadPart[] = [];
    if (showsLesson && lesson?.version === 2 && guideArtifact) parts.push(...unitLessonParts({
      lesson, section, progress: unitProgress ?? emptyBeginnerProgress(), reached: reachedStep, onChange: changeLesson,
      passageInPane: panelName === "passage", onOpenPassage: () => setPanelChoice("passage"), passageRef, flagSourceId: guideArtifact.id, opening,
    }));
    else if (showsLesson) parts.push({ place: "reading", content: <>
      <div className={hx.agentTurn}>
        {(recheck.kind === "due" || recheckResultOpen) && renderRecheck(paper.id)}
        {opening}
        {!guide && !historyLoading && !historyError && !generating && !guideError && <p>This unit starts with a short lesson: the ideas and words behind the section, then the paper itself, then a few questions in your own words.</p>}
      </div>
      {lesson && guideArtifact && <BeginnerLesson
        key={guideArtifact.id}
        lesson={lesson}
        section={section}
        progress={unitProgress ?? emptyBeginnerProgress()}
        onChange={changeLesson}
        hasNext={hasNextSection}
        onContinue={() => { if (hasNextSection) openSection(sections[sectionIndex + 1].id); else changeLesson((current) => ({ ...current, step: "reading" })); }}
        onFinish={async () => { if (await workspace.flush()) router.push("/dashboard"); }}
        passageInPane={panelName === "passage"}
        passageRef={passageRef}
        renderFollowUp={(context) => <AskFollowUp paperId={paper.id} section={section} context={context} onSave={saveReaderQuestion} />}
        flagSourceId={guideArtifact.id}
      />}
      {activeView === "guide" && guide && !guide.beginner && stage !== "PREVIEW" && (
                      <section className={styles.sectionGuide} aria-label={`Reading guide for ${guide.sourceSection.title}`}>
                        <p className={styles.legacyNote}>This is an older saved guide, so help wasn’t tracked for it. For the step-by-step lesson, choose “New lesson version” in the ⋯ menu. This guide and its answers stay saved.</p>
                        <h2>Objective</h2>
                        <GuideItem item={guide.objective} />
                        <h2>Prerequisite concepts</h2>
                        {guide.prerequisiteConcepts.length ? <ul>{guide.prerequisiteConcepts.map((item, index) => <li key={`prerequisite-${index}`}><GuideItem item={item} /></li>)}</ul> : <p className={styles.guideEmpty}>No prerequisite concepts were identified from this section.</p>}
                        <h2>Key ideas to watch for</h2>
                        <ul>{guide.keyIdeas.map((item, index) => <li key={`idea-${index}`}><GuideItem item={item} /></li>)}</ul>
                        <h2>Important terminology</h2>
                        {guide.terminology.length ? <ul>{guide.terminology.map((item, index) => <li key={`term-${index}`}><strong>{item.term}</strong> — {item.meaning}<details className={styles.guideEvidence}><summary>Source evidence</summary><blockquote>{item.sourceEvidence}</blockquote></details></li>)}</ul> : <p className={styles.guideEmpty}>No section-specific terminology was identified.</p>}
                        <h2>Reading prompts</h2>
                        <ol>{guide.readingPrompts.map((item, index) => <li key={`prompt-${index}`}><GuideItem item={item} /></li>)}</ol>
                                              </section>
                    )}
      {guide && !lesson && <details className={styles.textFallback}>
                      <summary>Read extracted section text</summary>
                      <div className={styles.sectionList} aria-label="Detected paper sections">
                      {sections.map((section) => (
                        <details className={styles.paperSection} key={section.id} open={stage === "READING" && section.id === selectedSection?.id}>
                          <summary>
                            <span>{section.title}</span>
                            <span className={styles.sectionOrder}>Section {section.order}</span>
                          </summary>
                          <pre className={styles.extractedText}>{section.content}</pre>
                        </details>
                      ))}
                      </div>
                    </details>}
    </> });
    if (showsQuestions) questionSet.questions.slice(0, shownQuestions).forEach((question, index) => {
      const answer = answers[question.id] ?? EMPTY_ANSWER;
      const lookup = { paperId: paper.id, sectionId: section.id, question: question.question };
      const graded = currentGrade(answer) !== null;
      parts.push({ place: `question-${index + 1}`, content: <>
        {index === 0 && <>
          <UserTurn>{askMe}</UserTurn>
          <ToolRow state="done" name="Write questions" arg={section.title} result={`${total} open questions. Answer in your own words; each one is graded against the paper.`} />
        </>}
        <CheckpointTurn
          question={question} index={index} total={total} answer={answer} section={section}
          attempt={graded ? findAttemptForAnswer(savedAttempts, { ...lookup, attemptId: answer.attemptId, answer: answer.gradedAnswer ?? "" }) ?? null : null}
          attemptsLoading={attemptsLoading}
          questionSourceId={questionArtifact.id}
          feedbackAttemptId={graded ? findGradedAttemptId(savedAttempts, { ...lookup, answer: answer.gradedAnswer }) : null}
          stream={streamingGrade === question.id} onStreamed={() => setStreamingGrade(null)}
          onEdit={() => { setQuestionIndex(() => index); setEditingQuestion(question.id); }}
          onRetryGrade={() => { if (!answer.isGrading && answer.submitted !== null) void gradeAnswer(question, answer.submitted); }}
          onRetrySave={() => { if (answer.persistence !== "saving" && answer.grade) void saveCompletedAttempt(question, answer.gradedAnswer ?? answer.submitted ?? answer.draft, answer.grade); }}
          onChallenge={(attemptId, reason) => challengeCheckpointGrade(attemptId, question.id, reason)}
        />
      </> });
    });
    // With nothing open yet (a checkpoint before its lesson), the thread still says what was opened.
    if (parts.length === 0) parts.push({ place: "reading", content: <div className={hx.agentTurn}>{opening}</div> });

    const nextUnit = <button type="button" className={hx.next} onClick={() => { updateSection(selectedSectionId, finishUnit); if (hasNextSection) openSection(sections[sectionIndex + 1].id); else router.push(paperHref(paper.id)); }}>{hasNextSection ? "Continue to the next unit" : "Back to the course"}</button>;
    const openQuestion = questionSet?.questions.findIndex((question, index) => index !== questionIndex && currentGrade(answers[question.id] ?? EMPTY_ANSWER) === null) ?? -1;
    const activeQuestion = showsQuestions ? questionSet.questions[questionIndex] ?? null : null;
    const activeAnswer = activeQuestion ? answers[activeQuestion.id] ?? EMPTY_ANSWER : null;
    const activeGrade = activeAnswer ? currentGrade(activeAnswer) : null;

    /** The one next step, always last in the thread. */
    function next() {
      if (generating || historyLoading) return null;
      if (stage === "NEXT_SECTION") return <section className={hx.agentTurn} aria-labelledby={`${id}-complete-heading`}>
        <h2 id={`${id}-complete-heading`} className={styles.threadHeading}>You finished the paper.</h2>
        {paperResults?.questionsAnswered ? <p>{paperResults.questionsAnswered} saved answer{paperResults.questionsAnswered === 1 ? "" : "s"}, {paperResults.averageScorePercent}% on average.</p> : null}
        {paperResults && paperResults.conceptsNeedingReview.length > 0 && <p><strong>Worth revisiting:</strong> <PassageText text={paperResults.conceptsNeedingReview.join(", ")} /></p>}
        <div className={hx.actions}>
          <button type="button" className={hx.next} onClick={openSynthesis}>{synthesisStarted ? "Continue the paper test" : "Start the paper test"}</button>
          <Link className={hx.quiet} href="/dashboard/results">See your results</Link>
          <Link className={hx.quiet} href={paperSummaryHref(paper.id)}>Paper summary</Link>
          <button type="button" className={hx.quiet} onClick={startAnotherPaper}>New session</button>
        </div>
      </section>;
      if (showsQuestions) {
        if (activeAnswer?.isGrading) return null;
        if (activeGrade && openQuestion >= 0) return <button type="button" className={hx.next} onClick={() => setQuestionIndex(() => openQuestion)}>{openQuestion > questionIndex ? "Next question" : `Go to question ${openQuestion + 1}`}</button>;
        if (!unitAllGraded) return null;
        if (!unitFlowEnabled) return stage === "CHECKPOINT" ? <button type="button" className={hx.next} onClick={() => transition({ type: "CHECKPOINT_COMPLETE" })}>View section feedback</button>
          : stage === "FEEDBACK" ? <button type="button" className={hx.next} onClick={() => transition({ type: "REVIEW_FEEDBACK" })}>Review section</button>
          : stage === "REVIEW" ? <button type="button" className={hx.next} onClick={() => { if (hasNextSection) openSection(sections[sectionIndex + 1].id); else transition({ type: "ADVANCE_SECTION", hasNextSection: false }); }}>{hasNextSection ? "Continue to the next unit" : "Finish paper"}</button> : null;
        return <section className={hx.agentTurn} data-turn="feedback" aria-label="Unit feedback">
          <ToolRow state="done" name="Finish unit" arg={section.title} result={`${total} of ${total} questions graded`} />
          <p>That’s the unit. Here is how each answer did; choose one to go back and improve it.</p>
          <ol className={styles.scoreList}>{questionSet.questions.map((question, index) => { const grade = answers[question.id]?.challengedGrade ?? answers[question.id]?.grade; return <li key={question.id}><button type="button" onClick={() => jumpTo(`question-${index + 1}`)}><span>{grade?.score ?? 0}/{grade?.maxScore ?? 5}</span>{question.question}</button></li>; })}</ol>
          <div className={hx.actions}>{nextUnit}</div>
        </section>;
      }
      if (unitFlowEnabled && lesson) {
        if (!lesson.suitable) return nextUnit;
        if (activeView === "questions") return questionError ? null : <button type="button" className={hx.next} disabled={!selectedSection} aria-disabled={blocked} onClick={() => void handleQuestionGeneration()}>Write the questions</button>;
        return reachedStep === "background" ? <button type="button" className={hx.next} onClick={() => selectUnitStep("vocabulary")}>Continue to vocabulary</button>
          : reachedStep === "vocabulary" ? <button type="button" className={hx.next} onClick={() => selectUnitStep("reading")}>Continue to the paper</button>
          : <button type="button" className={hx.next} onClick={() => openUnitApply(true)}>I’ve read it. Ask me about it</button>;
      }
      if (activeView === "guide" && !lesson) {
        if (guideError) return null;
        if (!guide || stage === "PREVIEW") return historyError ? null : <button type="button" className={hx.next} disabled={!selectedSection} aria-disabled={blocked} onClick={() => void handleGuideGeneration()}>{guide ? "Open saved guide" : "Prepare lesson"}</button>;
        return stage === "READING" && !questionError ? <button type="button" className={hx.next} aria-disabled={blocked} onClick={() => void handleQuestionGeneration()}>Start the checkpoint</button> : null;
      }
      if (activeView === "questions") return canStartCheckpoint
        ? questionError ? null : <button type="button" className={hx.next} disabled={!selectedSection} aria-disabled={blocked} onClick={() => void handleQuestionGeneration()}>{questionSet ? "Open checkpoint" : "Start the checkpoint"}</button>
        : <div className={hx.agentTurn}><p>Start with the lesson. The questions open after you read the paper step.</p><button type="button" className={hx.next} onClick={() => changeMode("guide")}>Go to the lesson</button></div>;
      return null;
    }

    const end = <div className={hx.agentTurn} data-turn="next">
      {/* The learner's turn shows as soon as it is sent, not once the questions are in. */}
      {!showsQuestions && (isGenerating || questionError || stoppedGeneration?.kind === "questions") && <UserTurn>{askMe}</UserTurn>}
      {generating && <div><ToolRow state="running" name={isGeneratingGuide ? "Prepare lesson" : "Write questions"} arg={section.title} result={isGeneratingGuide ? GUIDE_THINKING : QUESTIONS_THINKING}><button type="button" className={hx.quiet} onClick={stopGeneration}>Stop</button></ToolRow></div>}
      {/* Announced by the workspace status region; this is the visible copy (T0111, F153). */}
      {!generating && stoppedGeneration && <div aria-hidden="true"><ToolRow state="stopped" name={stoppedGeneration.kind === "guide" ? "Prepare lesson" : "Write questions"} result={stoppedMessage(stoppedGeneration.kind, stoppedGeneration.regenerate)} /></div>}
      {questionError && <div role="alert" data-generation-error=""><ToolRow state="failed" name="Write questions" arg={section.title} result={questionError}>{!generationErrorFinal && <button type="button" className={hx.quiet} aria-disabled={blocked} onClick={() => void handleQuestionGeneration()}>Retry</button>}</ToolRow></div>}
      {guideError && <div role="alert" data-generation-error=""><ToolRow state="failed" name="Prepare lesson" arg={section.title} result={guideError}>{!generationErrorFinal && <button type="button" className={hx.quiet} aria-disabled={blocked} onClick={() => void handleGuideGeneration()}>Retry</button>}</ToolRow></div>}
      {next()}
      {showsQuestions && unitAllGraded && questionSet.researchQuestions && <section className={styles.researchQuestions} aria-label="Proposed research questions">
                      <details><summary>Advanced: proposed research questions</summary>
                      <p>Proposals grounded in {questionSet.sourceSection.title}{paper?.metadata?.fullTextAvailable === false ? " (abstract only)" : ""}.</p>
                      {questionSet.researchQuestions.length === 0 && <p>No explicit research gap was supported by this section. Try the discussion, limitations, or conclusion section.</p>}
                      {questionSet.researchQuestions.map((question) => <article key={question.question}>
                        <h3><PassageText text={question.question} /></h3><p><PassageText text={question.rationale} /></p><p><strong>Research gap:</strong> <PassageText text={question.researchGap} /></p>
                        <blockquote><PassageText text={question.sourceEvidence} /></blockquote><p>Source: {question.sourceSection.title}</p>
                      </article>)}
                    </details></section>}
    </div>;

    const followUp = activeQuestion && activeGrade && (activeGrade.missingConcepts.length > 0 || activeGrade.misconceptions.length > 0)
      ? { kind: "checkpoint" as const, label: checkpointFollowUpLabel(activeQuestion.question, activeGrade.missingConcepts, activeGrade.misconceptions) } : null;
    const answerDraft: AnswerDraft | null = activeQuestion && activeAnswer ? {
      id: activeQuestion.id,
      label: `Answer question ${questionIndex + 1}`,
      value: activeAnswer.draft,
      maxLength: ANSWER_MAX,
      grading: activeAnswer.isGrading,
      graded: activeGrade !== null,
      editing: editingQuestion === activeQuestion.id,
      onChange: (draft) => {
        transition({ type: "ANSWER_EDITED" });
        updateAnswer(activeQuestion.id, { draft, grade: activeAnswer.gradedAnswer === draft ? activeAnswer.grade : null, gradingError: null });
      },
      onSubmit: () => {
        if (activeAnswer.isGrading || activeGrade) return;
        setEditingQuestion(null);
        void gradeAnswer(activeQuestion, activeAnswer.draft);
      },
    } : null;
    const planStep: UnitStep = showsQuestions ? unitAllGraded ? "feedback" : "apply" : activeView === "questions" ? "apply" : reachedStep;
    const defaultTurn = generating || questionError || guideError || stoppedGeneration ? "next"
      : showsQuestions && (activeView === "questions") ? activeAnswer?.submitted != null ? `answer-${questionIndex + 1}` : `question-${questionIndex + 1}`
      : unitFlowEnabled ? reachedStep : null;
    return <UnitSession
      key={`${paper.id}:${section.id}`}
      paperId={paper.id}
      section={section}
      history={sectionProgress.readerQuestions ?? []}
      onSave={saveReaderQuestion}
      passageRef={passageRef}
      focusEntryId={lessonFocusId}
      parts={parts}
      end={end}
      place={showsQuestions ? `question-${questionIndex + 1}` : showsLesson && unitFlowEnabled ? reachedStep : "reading"}
      turn={jump.turn ?? defaultTurn}
      turnRequest={jump.count}
      answer={answerDraft}
      askContext={followUp}
      plan={unitFlowEnabled && lesson?.suitable ? <UnitPlan step={planStep} disabled={busy} onSelect={(step) => {
        const shown = UNIT_STEPS.indexOf(step) <= UNIT_STEPS.indexOf(planStep);
        if (step === "apply" || step === "feedback") { if (shown && showsQuestions) jumpTo(step === "feedback" ? "feedback" : `question-${questionIndex + 1}`); else selectUnitStep(step); }
        else if (shown) jumpTo(step);
        else selectUnitStep(step);
      }} /> : undefined}
      onAttach={() => { if (!wideLayout) setPanelChoice(null); }}
    />;
  }


  function renderResults() {
    const notices = (
      <>
        {deleteFeedback && <p role="status" className={styles.saveNotice}>{deleteFeedback}</p>}
        {deleteError && <p role="alert" className={styles.error}>{deleteError}</p>}
        {legacyCount > 0 && !attemptsLoading && !attemptsError && (
          <div className={styles.legacyClaim}>
            <p>{legacyCount} older attempt{legacyCount === 1 ? "" : "s"} are still tied to this browser profile. Its cookie proves access to those attempts, but does not prove who originally saved them. Another person using this browser profile could claim them. Claim only attempts that belong to you.</p>
            <button type="button" className={styles.retryGrade} disabled={isClaimingLegacy} onClick={() => void claimLegacyAttempts()}>
              {isClaimingLegacy ? "Claiming…" : "Claim older attempts for my account"}
            </button>
          </div>
        )}
        {claimFeedback && <p role="status" className={styles.saveNotice}>{claimFeedback}</p>}
        <RecheckResults papers={resultsPapers} />
      </>
    );
    return (
      <ResultsPage
        results={buildResults({ papers: resultsPapers, attempts: savedAttempts })}
        loading={attemptsLoading || (workspace.libraryLoading && workspace.papers.length === 0)}
        attemptsError={attemptsLoading ? null : attemptsError}
        onRetryAttempts={() => void refreshAttempts()}
        libraryError={workspace.libraryError}
        onRetryLibrary={() => void workspace.refreshLibrary(workspace.nextCursor ?? undefined)}
        loadingMorePapers={workspace.nextCursor !== null && workspace.libraryError === null}
        notices={notices}
        deletingAttemptId={deletingAttemptId}
        deletingAll={deletingAllAttempts}
        onDeleteAttempt={(attemptId) => void deleteSavedAttempts(attemptId)}
        onDeleteAll={() => void deleteSavedAttempts()}
      />
    );
  }

  // The research workspace (T0053) renders its own page beside the sidebar. Staying mounted keeps drafts and
  // in-flight requests here; only the sidebar shows, laid out as a column of the dashboard grid (`data-research-nav`).
  const sidebar = <WorkspaceNav
    view={view}
    papers={workspace.papers}
    loading={workspace.libraryLoading}
    error={workspace.libraryError}
    activePaperId={"paperId" in view ? view.paperId : null}
    onNewPaper={startAnotherPaper}
    onRetry={() => void workspace.refreshLibrary()}
    streak={{ count: activityCalendar.currentStreak, answeredToday: activityCalendar.answeredToday, loading: attemptsLoading }}
    feedbackUrl={feedbackUrl}
    researchEnabled={researchEnabled}
  />;
  if (view.name === "research") return <div className={styles.researchNav} data-research-nav="">{sidebar}</div>;
  // An open unit fills the window as a session; every other page scrolls inside the main column.
  const unitShown = view.name === "unit" && paper?.id === view.paperId;
  return (
    <div className={styles.dashboardLayout}>
      {sidebar}
      <main ref={mainRef} id="main-content" tabIndex={-1} className={styles.dashboardMain} data-session={unitShown || undefined}>
        {/* Stays mounted across views, so opening a paper and loading its saved versions are announced (T0105). */}
        <p role="status" className={styles.visuallyHidden}>{paperOpening ? PAPER_OPENING : view.name === "unit" && historyLoading ? HISTORY_LOADING : ""}</p>
        <div key={view.name === "paper" || view.name === "unit" ? `paper-${view.paperId}` : view.name === "summary" ? `${view.name}-${view.paperId}` : view.name} className={styles.viewEnter}>
          {!unitShown && renderNotices()}
          {view.name === "home" && aiSetupNeeded && <AiSetupCard />}
          {view.name === "home" && renderHome()}
          {view.name === "library" && <PaperLibrary papers={libraryCourses} attempts={savedAttempts} attemptsReady={!attemptsLoading && !attemptsError} loading={workspace.libraryLoading} error={workspace.libraryError} hasMore={workspace.nextCursor !== null} onLoadMore={() => void workspace.refreshLibrary(workspace.nextCursor ?? undefined)} onRetry={() => void workspace.refreshLibrary()} />}
          {view.name === "paper" && renderCourse(view.paperId)}
          {view.name === "unit" && renderPaper(view.paperId)}
          {view.name === "summary" && <PaperSummary
            paperId={view.paperId}
            livePaper={paper?.id === view.paperId ? { ...paper, progress } : null}
            attempts={attemptsLoading ? { status: "loading" } : attemptsError ? { status: "error" } : { status: "ready", attempts: savedAttempts }}
            onRetryAttempts={() => void refreshAttempts()}
          />}
          {view.name === "results" && renderResults()}
          {view.name === "profile" && <ProfilePanel calendar={activityCalendar} papersSaved={workspace.totalPapers ?? workspace.papers.length} attemptsLoading={attemptsLoading} attemptsError={attemptsError} />}
        </div>
      </main>
    </div>
  );
}

/** True when focus fell back to the page body, as it does when the focused control is removed. */
function focusDropped() {
  return !document.activeElement || document.activeElement === document.body;
}

const STAGE_LABELS: Record<LearningStage, string> = {
  PREVIEW: "Preview",
  READING: "Reading",
  CHECKPOINT: "Answering questions",
  FEEDBACK: "Feedback ready",
  REVIEW: "Reviewing",
  NEXT_SECTION: "Paper complete",
};

function hasTeachableSection(paper: PaperWorkspace): boolean {
  return paper.sections.some(({ title, content }) => content.trim().length > 0 && content.length <= 100_000 && !isBackMatterTitle(title));
}

function GuideItem({ item }: { item: { text: string; sourceEvidence: string } }) {
  return <>{item.text}<details className={styles.guideEvidence}><summary>Source evidence</summary><blockquote>{item.sourceEvidence}</blockquote></details></>;
}

const GUIDE_THINKING = "Preparing your lesson…";
const PAPER_OPENING = "Opening paper…";
const HISTORY_LOADING = "Loading saved versions…";
const QUESTIONS_THINKING = "Writing questions based on this section…";

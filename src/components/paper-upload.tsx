"use client";

import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, type ChangeEvent } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { z } from "zod";
import { formatFileSize, validatePaperFile } from "../lib/paper-file";
import { extractPaper, type PaperExtractionResult } from "../lib/pdf-extraction";
import { ANSWER_MAX, AnswerGradeSchema, type AnswerGrade } from "../lib/grading";
import type { Question } from "../lib/questions";
import type { LearningFlowAction, LearningStage } from "../lib/learning-flow";
import { withStageTransition } from "../lib/workspace-updates";
import { SavedAttemptSchema, attemptGradeOfRecord, findAttemptForAnswer, withSavedAttempt, withoutPaperAttempts, type SavedAttempt } from "../lib/attempts";
import { CheckpointChallengeResponseSchema } from "../lib/grade-challenge";
import { CheckpointRubricEvidence, GradeChallenge, challengeErrorMessage, challengeView } from "./grade-challenge";
import { summarizePaperAttempts } from "../lib/paper-results";
import { buildResults } from "../lib/results";
import { plainTitle } from "../lib/math-segments";
import { paperDisplayName } from "../lib/paper-display";
import { emptySectionProgress, emptyWorkspaceAnswer, MAX_ORIGINAL_PDF_BYTES, type WorkspaceAnswer, type PaperWorkspace, type WorkspaceProgress } from "../lib/paper-workspaces";
import { GenerationHistorySchema, GenerationResponseSchema, type GenerationArtifact } from "../lib/generation-cache";
import { generationRecoveryKey, generationRecoveryPrefix, readPendingGeneration, shouldRetainPendingGeneration, type PendingGeneration } from "../lib/workspace-recovery";
import { notifyAiUsageChanged } from "../lib/usage-events";
import { classifyGenerationFailure, generationRequestSignal, GENERATION_TIMEOUT_MS, stoppedMessage, type GenerationKind } from "../lib/generation-deadline";
import { usePaperWorkspace, readApiResponse, requireSignedInResponse } from "./use-paper-workspace";
import { useLessonLink } from "./use-lesson-link";
import PdfViewer, { type FigureAskRenderer } from "./pdf-viewer";
import { partForView, unitHref, type UnitPart } from "../lib/workspace-routes";
import WorkspaceNav, { paperHref, paperSummaryHref, useModifierLabel, workspaceView } from "./paper-library-sidebar";
import PaperLibrary from "./paper-library";
import ActivityTracker from "./activity-tracker";
import StreamText from "./motion/stream-text";
import { ACTIVITY_DISPLAY_WEEKS, buildActivityCalendar } from "../lib/activity";
import ContinueLearning from "./continue-learning";
import PaperDetailsPanel from "./paper-details-panel";
import styles from "./paper-upload.module.css";
import AiSetupCard from "./ai-setup-card";
import BeginnerLesson from "./beginner-lesson";
import { UnitFlowProgress } from "./unit-lesson";
import LearningToolbar from "./learning-toolbar";
import { PassagePane, SplitReader, useWideContainer } from "./split-reader";
import { AskFollowUp, FigureQuestion, ReaderQuestions, type ReaderQuestionTarget } from "./reader-questions";
import { ContentFlag, ContentFlagsProvider } from "./content-flag";
import { findGradedAttemptId } from "../lib/content-flags";
import { appendReaderQuestion, checkpointFollowUpLabel, type ReaderQuestionEntry } from "../lib/reader-questions";
import { emptyBeginnerProgress, isHelpRequest, requestLessonHelp } from "../lib/beginner-lesson";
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
type LocalAnswer = Omit<WorkspaceAnswer, "persistence"> & Omit<AnswerActivity, "saving"> & { persistence: "idle" | "saving" | "saved" | "failed" };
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
  const arxivInputRef = useRef<HTMLInputElement>(null);
  const learningPanelRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  // T0096: a finished request can unmount the control that started it. These hand focus to the result instead.
  const pendingMainFocus = useRef(false);
  const pendingGenerationFocus = useRef(false);
  // Measure main and sidebar together: hiding the sidebar widens the main column, which would make the split flicker.
  const paperLayoutRef = useRef<HTMLDivElement>(null);
  const passageRef = useRef<HTMLDivElement>(null);
  const wideLayout = useWideContainer(paperLayoutRef, 1000);
  const [passagePaneOpen, setPassagePaneOpen] = useState(true);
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
  // null follows the default for the current view; a click records an explicit choice.
  const [originalChoice, setOriginalChoice] = useState<boolean | null>(null);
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
  const modKey = useModifierLabel();
  const [streamingGrade, setStreamingGrade] = useState<string | null>(null);
  const fileInputId = `${id}-paper`;
  const descriptionId = `${id}-description`;
  const selectionId = `${id}-selection`;
  const errorId = `${id}-error`;
  const controlLabel = selectedFile || paper ? "Choose another paper" : "Choose a paper";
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
  // The outline, the synthesis and the orientation each replace the toolbar and the lesson area while open.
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
  // Older guides are read beside the paper; the beginner lesson shows the passage itself.
  const originalOpen = !panelOpen && (!learningReady || (originalChoice ?? (activeView === "guide" && Boolean(guide) && !guide?.beginner && stage !== "PREVIEW")));
  const lessonStep = activeView === "guide" && guide?.beginner?.suitable && guideArtifact ? unitFlowEnabled ? unitProgress?.unitStep : unitProgress?.step : null;
  const busy = paperOpening || isExtracting || pdfSaving || isGenerating || isGeneratingGuide || Object.values(answerActivity).some((item) => item.isGrading || item.saving);
  // A sidebar lesson-question link opens its section once the paper is idle, as the outline would. Revealing it only
  // changes what is on screen (closes the outline/synthesis/orientation panels, opens the passage pane), never progress.
  const lessonFocusId = useLessonLink({
    paper: (view.name === "paper" || view.name === "unit") && paper?.id === view.paperId ? paper : null,
    pathSectionId: view.name === "unit" ? view.sectionId : null,
    part: view.name === "unit" ? view.part : null,
    progress, selectedSectionId, ready: !busy && !historyLoading, selectSection,
    reveal: () => { setOutlinePaperId(null); setSynthesisPaperId(null); setOrientationPaperId(null); setPassagePaneOpen(true); },
  });
  // The passage sits beside the lesson's Read and Check steps, beside an open checkpoint, and beside a linked question, when there is room.
  const splitEligible = wideLayout && !panelOpen && Boolean(selectedSection) && (lessonStep === "reading" || lessonStep === "practice" || (activeView === "questions" && hasQuestions) || lessonFocusId !== null);
  const splitActive = splitEligible && passagePaneOpen;
  // Without room for the pane, a linked question gets its own panel above the lesson, whatever step the lesson is on.
  const focusedReaderStandalone = lessonFocusId !== null && !splitEligible;
  const canStartCheckpoint = Boolean(guide?.beginner) || stage === "READING" || Boolean(paper?.metadata?.arxivId && !questionSet);
  // Shown under whichever passage is on screen: the side-by-side pane, or the lesson's Read step when stacked.
  const readerQuestions = (inPane: boolean) => paper && selectedSection
    ? <ReaderQuestions key={`${paper.id}:${selectedSection.id}`} paperId={paper.id} section={selectedSection} history={sectionProgress.readerQuestions ?? []} onSave={saveReaderQuestion} passageRef={passageRef} collapsible={inPane} focusEntryId={lessonFocusId} />
    : null;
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
  function openSynthesis() { if (!paper) return; setSynthesisPaperId(paper.id); replaceUnitPart("test"); }
  /** Closing the Paper test drops `?part=test`; the part-less URL keeps the unit's saved view. */
  function closeSynthesis() { setSynthesisPaperId(null); replaceUnitPart(null); }
  function setQuestionIndex(update: (current: number) => number) { updateSection(selectedSectionId, (current) => ({ ...current, questionIndex: update(current.questionIndex) })); }
  // An action that leaves the stage as it is changes nothing, so it is skipped (T0100).
  function transition(action: LearningFlowAction) { updateSection(selectedSectionId, (current) => withStageTransition(current, action)); }
  function updateAnswer(questionId: string, changes: Partial<WorkspaceAnswer> & Partial<AnswerActivity>) {
    const { isGrading, gradingError, persistenceError, saving, ...savedChanges } = changes;
    updateSection(selectedSectionId, (current) => ({ ...current, answers: { ...current.answers, [questionId]: { ...(current.answers[questionId] ?? emptyWorkspaceAnswer()), ...savedChanges } } }));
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
      // The outline opens first, so no lesson is generated until the learner has chosen their sections.
      if (!saved.duplicate) {
        const section = researchSection(saved.paper);
        if (section) updateProgress((current) => ({ ...current, sectionId: section.id }));
        else setError("No section is short enough for question generation. The extracted text is available for reading.");
      }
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
  const unitTitle = view.name === "unit" && selectedSection ? `Unit ${sectionIndex + 1}: ${plainTitle(selectedSection.title)} · ` : "";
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
  // "Saved" pulses once only when a save actually lands (saving → saved), not when a paper first opens already saved.
  // Adjusting state during render on a change is React's pattern for deriving from a previous value.
  const [lastSaveStatus, setLastSaveStatus] = useState(workspace.saveStatus);
  const [justSaved, setJustSaved] = useState(false);
  if (workspace.saveStatus !== lastSaveStatus) {
    setJustSaved(lastSaveStatus === "saving" && workspace.saveStatus === "saved");
    setLastSaveStatus(workspace.saveStatus);
  }
  const saveLabel = workspace.saveStatus === "saved" ? "All changes saved" : workspace.saveStatus === "saving" ? "Saving your progress…" : workspace.saveStatus === "conflict" ? "Conflicting saved versions" : workspace.saveStatus === "failed" ? "Save failed" : "";

  function renderHome() {
    const arxivStatus = arxivProgress ? ARXIV_PROGRESS[arxivProgress] : "Retrieving the paper from arXiv…";
    return (
      <>
        <header className={styles.workspaceGreeting}>
          <h1>Which paper are you reading?</h1>
          <p>Paste an arXiv link. You read one section at a time: a short lesson first, then questions answered from the paper itself.</p>
        </header>
        <section id="explore-paper" tabIndex={-1} className={styles.arxivInput} aria-labelledby={`${id}-arxiv-heading`}>
          <h2 id={`${id}-arxiv-heading`} className={styles.visuallyHidden}>Explore a new paper</h2>
          <form noValidate onSubmit={(event) => { event.preventDefault(); void handleArxivImport(); }}>
            <label className={styles.visuallyHidden} htmlFor={`${id}-arxiv-url`}>arXiv link or ID</label>
            <div className={styles.arxivInputRow}>
              <input
                ref={arxivInputRef}
                id={`${id}-arxiv-url`}
                type="text"
                inputMode="url"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={500}
                value={arxivUrl}
                onChange={(event) => { setArxivUrl(event.currentTarget.value); setArxivError(null); }}
                readOnly={busy}
                placeholder="arXiv link or ID, e.g. 2401.12345"
                aria-describedby={arxivError ? `${id}-arxiv-error` : undefined}
                aria-invalid={arxivError ? true : undefined}
              />
              <button className={styles.extractButton} aria-disabled={busy || undefined} type="submit">{isImporting ? "Importing…" : "Explore paper"}</button>
            </div>
            {arxivError && <p id={`${id}-arxiv-error`} className={styles.error} role="alert">{arxivError}</p>}
          </form>
          {!isImporting && !paper && !selectedFile && !workspace.libraryLoading && workspace.papers.length === 0 && (
            <div className={styles.starterPapers} role="group" aria-labelledby={`${id}-starters`}>
              <span id={`${id}-starters`}>Or start with</span>
              {STARTER_PAPERS.map(({ arxivId, title }) => (
                <button key={arxivId} type="button" disabled={busy} onClick={() => void handleArxivImport(arxivId)}>{title}</button>
              ))}
            </div>
          )}
          {/* Stays mounted so each import or extraction step is announced; the lines below are the visible copy. */}
          <p role="status" className={styles.visuallyHidden}>{isImporting ? arxivStatus : isExtracting && selectedFile ? "Extracting text…" : ""}</p>
          {isImporting && (
            <div className={styles.importStatus}>
              <p aria-hidden="true" className={styles.working}>{arxivStatus}</p>
              {arxivProgress && arxivProgress !== "saving" && <button type="button" className={styles.retryGrade} onClick={() => arxivController.current?.abort()}>Cancel import</button>}
            </div>
          )}
          <details className={styles.pdfFallback} open={selectedFile !== null}>
            <summary>Upload a PDF instead</summary>
            <div className={styles.selectionRow}>
              <svg className={styles.paperIcon} viewBox="0 0 32 40" aria-hidden="true">
                <path d="M6 2h13l7 7v29H6zM19 2v7h7M11 17h10M11 23h10M11 29h7" />
              </svg>
              <div className={styles.selection}>
                <div id={selectionId} role="status" aria-live="polite" aria-atomic="true">
                  {selectedFile && (
                    <>
                      <p className={styles.filename}>{selectedFile.name}</p>
                      <p className={styles.metadata}>{formatFileSize(selectedFile.size)}</p>
                    </>
                  )}
                </div>
              </div>
              <div className={styles.control}>
                <input
                  id={fileInputId}
                  type="file"
                  accept=".pdf,application/pdf"
                  className={styles.fileInput}
                  aria-label={controlLabel}
                  aria-describedby={describedBy}
                  aria-invalid={error ? true : undefined}
                  onChange={(event) => void handleSelection(event)}
                  disabled={busy}
                  tabIndex={0}
                />
                <label htmlFor={fileInputId} className={styles.chooseButton} aria-describedby={describedBy}>
                  {controlLabel}
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15M13 5l7 7-7 7" /></svg>
                </label>
              </div>
            </div>
            {selectedFile && !paper?.hasPdf && <label className={styles.pdfOptIn}><input type="checkbox" checked={storeOriginal} disabled={busy} onChange={(event) => setStoreOriginal(event.currentTarget.checked)} />Also save the original PDF (up to 20 MB)</label>}
            {paper && selectedFile && storeOriginal && !paper.hasPdf && <button type="button" className={styles.retryGrade} disabled={busy} onClick={() => void saveOriginalPdf(paper, selectedFile)}>{pdfSaving ? "Saving original PDF…" : "Save original PDF"}</button>}
            {selectedFile && !paper && (
              <button type="button" className={styles.extractButton} aria-disabled={busy || undefined} onClick={() => void handleExtraction()}>
                {isExtracting ? "Extracting and saving…" : extraction?.status === "success" ? "Retry saving paper" : "Extract and save paper"}
              </button>
            )}
            {selectedFile && !paper && extraction && extraction.status !== "success" && <p className={styles.error} role="alert">{extraction.error.message}</p>}
            {isExtracting && selectedFile && <p aria-hidden="true" className={`${styles.description} ${styles.working}`}>Extracting text…</p>}
          </details>
          <p id={descriptionId} className={styles.dataDisclosure}>
            Use only public, published papers. Selected text and your answers are sent to Google Gemini. <Link href="/data-handling" target="_blank" rel="noopener noreferrer">Data handling</Link>
          </p>
        </section>
        <RecheckHomePrompt papers={libraryPapers} />
        <ContinueLearning papers={workspace.papers} attempts={savedAttempts} attemptsReady={!attemptsLoading && !attemptsError} />
        <ActivityTracker calendar={activityCalendar} loading={attemptsLoading} error={attemptsError} headingId="home-activity-heading" />
        {!paper && !selectedFile && !extraction && !workspace.libraryLoading && workspace.papers.length === 0 && (
          <section className={styles.emptyLearning} aria-labelledby={`${id}-how-heading`}>
            <h2 id={`${id}-how-heading`}>How it works</h2>
            <ol className={styles.howItWorks}><li>Paste an arXiv link or ID.</li><li>Read each section with a short guide.</li><li>Answer questions and get feedback.</li></ol>
          </section>
        )}
      </>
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

  function renderPaper(paperId: string) {
    if (paper?.id !== paperId) return renderPaperStatus();
    return (
      <div ref={paperLayoutRef} className={styles.paperLayout} data-reading={splitActive ? "split" : undefined}>
        {/* One pinned bar across the paper: which paper, where you are in it, and whether your work is saved. */}
        <header className={styles.paperBar}>
          <div className={styles.paperBarTitle}>
            <nav className={styles.breadcrumb} aria-label="Breadcrumb">
              <Link href="/dashboard/papers">Library</Link><span aria-hidden="true">/</span>
              <Link className={styles.breadcrumbPaper} href={paperHref(paperId)}>{paperTitle ?? "Untitled paper"}</Link>
              {selectedSection && <><span aria-hidden="true">/</span><span aria-current="page">Unit {sectionIndex + 1}</span></>}
            </nav>
            <h1 className={styles.paperHeading} data-unit={selectedSection ? "" : undefined}>{selectedSection ? `Unit ${sectionIndex + 1}: ${selectedSection.title}` : paperTitle ?? "Untitled paper"}</h1>
          </div>
          <div className={styles.paperBarMeta}>
            {/* One status region that stays mounted carries the full label; the keyed pill only restarts its pulse. */}
            {paper && <span role="status" className={styles.visuallyHidden}>{saveLabel}</span>}
            {paper && !saveProblem && saveLabel && <span key={workspace.saveStatus} className={styles.saveStatus} data-state={workspace.saveStatus} data-pulse={justSaved || undefined} aria-hidden="true" title={saveLabel}><strong>{workspace.saveStatus === "saving" ? "Saving…" : "Saved"}</strong></span>}
            {selectedSection && <p className={styles.stagePill}><span aria-hidden="true" />{STAGE_LABELS[stage]}</p>}
            {paper && <Link className={styles.textButton} href={paperSummaryHref(paper.id)}>Summary</Link>}
            {paper && <button type="button" className={styles.deletePaperButton} disabled={busy || deletingPaper} onClick={() => void deleteOpenPaper(paper.id, paperTitle ?? "this paper")}>{deletingPaper ? "Deleting…" : "Delete"}</button>}
          </div>
        </header>
        <div className={styles.paperMain}>
        {/* Stays mounted so a lesson or question request is announced when it starts; the orbs are the visible copy. */}
        <p role="status" className={styles.visuallyHidden}>{isGeneratingGuide ? GUIDE_THINKING : isGenerating ? QUESTIONS_THINKING : stoppedGeneration ? stoppedMessage(stoppedGeneration.kind, stoppedGeneration.regenerate) : ""}</p>
        {paperDeleteError && <p role="alert" className={styles.error}>{paperDeleteError}</p>}
        {paper && (saveProblem || workspace.saveError) && (
          <div className={styles.saveProblem}>
            {saveLabel && <strong>{saveLabel}</strong>}
            {workspace.saveError && <p role="alert">{workspace.saveError}</p>}
            {workspace.saveStatus === "failed" && <button type="button" className={styles.retryGrade} onClick={() => void workspace.flush()}>Retry saving progress</button>}
            {workspace.saveStatus === "conflict" && <div className={styles.versionActions}><button type="button" className={styles.retryGrade} onClick={() => { if (window.confirm("Discard this browser’s unsaved draft and load the saved version?")) void workspace.resolveConflict(false).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "The saved version could not be loaded.")); }}>Load saved version</button><button type="button" className={styles.retryGrade} onClick={() => { if (window.confirm("Replace the other device’s saved progress with this browser’s draft?")) void workspace.resolveConflict(true).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Your draft could not be saved.")); }}>Keep this draft</button></div>}
          </div>
        )}
        {paper?.metadata?.warnings.map((warning) => <p key={warning} className={styles.paperWarning} role="status">{warning}</p>)}
        <div className={styles.workspace}>
          {learningReady && !panelOpen && <LearningToolbar
            sections={sections}
            sectionIndex={sectionIndex}
            onSelectSection={openSection}
            disabled={busy || historyLoading}
            mode={activeView}
            onModeChange={changeMode}
            unitFlow={unitFlowEnabled}
            originalOpen={originalOpen}
            originalId={`${id}-original`}
            onToggleOriginal={() => setOriginalChoice(!originalOpen)}
            passageOpen={splitEligible ? passagePaneOpen : undefined}
            onTogglePassage={splitEligible ? () => setPassagePaneOpen((open) => !open) : undefined}
            passageId={`${id}-passage`}
            onOpenOutline={() => { if (paper) setOutlinePaperId(paper.id); }}
            onOpenSynthesis={openSynthesis}
            synthesisLabel={synthesisStarted ? "started" : synthesisGate.unlocked ? "unlocked" : `${synthesisGate.completed} of ${synthesisGate.total} checkpoints complete`}
            onOpenOrientation={() => { if (paper) setOrientationPaperId(paper.id); }}
            menu={<div className={styles.menuActions}>
              {artifacts.some((item) => item.kind === "guide") && <label>Lesson version<select aria-label="Saved lesson version" disabled={busy || historyLoading} {...guideVersionSelect}><option value="" disabled>Choose a saved lesson</option>{artifacts.filter((item) => item.kind === "guide").sort((a,b) => b.version - a.version).map((item) => <option key={item.id} value={item.id}>Version {item.version} · {new Date(item.createdAt).toLocaleString()}</option>)}</select></label>}
              {artifacts.some((item) => item.kind === "questions") && <label>Checkpoint version<select aria-label="Saved checkpoint version" disabled={busy || historyLoading} {...questionVersionSelect}><option value="" disabled>Choose a saved checkpoint</option>{artifacts.filter((item) => item.kind === "questions").sort((a,b) => b.version - a.version).map((item) => <option key={item.id} value={item.id}>Version {item.version} · {new Date(item.createdAt).toLocaleString()}</option>)}</select></label>}
              {olderGuides && <button type="button" className={styles.retryGrade} aria-disabled={busy || undefined} onClick={() => void loadOlderVersions("guide")}>Load older lesson versions</button>}
              {olderQuestions && <button type="button" className={styles.retryGrade} aria-disabled={busy || undefined} onClick={() => void loadOlderVersions("questions")}>Load older checkpoint versions</button>}
              <button type="button" className={styles.retryGrade} aria-disabled={busy || historyLoading || undefined} onClick={() => void generate("guide", true)}>New lesson version</button>
              {(guide || questionSet || paper?.metadata?.arxivId) && <button type="button" className={styles.retryGrade} aria-disabled={busy || historyLoading || undefined} onClick={() => void generate("questions", true)}>New checkpoint version</button>}
            </div>}
          />}
          {originalOpen && <section id={`${id}-original`} className={styles.pdfPane} aria-labelledby="original-paper-heading">
            <div className={styles.paneHeader}>
              <h2 id="original-paper-heading" className={styles.paneLabel}>Original paper</h2>
              {pdfUrl && <a className={styles.openPdf} href={pdfUrl} target="_blank" rel="noopener noreferrer">Open original PDF ↗</a>}
            </div>
            {pdfUrl && selectedFile ? <PdfViewer key={pdfUrl} file={selectedFile} pageNumber={progress.pdfPage} onPageChange={(pdfPage) => updateProgress((current) => ({ ...current, pdfPage }))} figureAsk={figureAsk} /> : selectedSection ? <div className={styles.sourceText}><h3>{selectedSection.title}</h3><pre className={styles.extractedText}>{selectedSection.content}</pre></div> : <p className={styles.emptyViewer}>The paper’s text or PDF pages will appear here once you add a paper.</p>}
          </section>}
        {extraction && (
          <section ref={learningPanelRef} tabIndex={-1} id="learning-panel" className={styles.extraction} aria-label="Learning">
            <ContentFlagsProvider paperId={paper?.id ?? null} sectionId={selectedSection?.id ?? null}>
            <SplitReader pane={splitActive && selectedSection ? <PassagePane key={selectedSection.id} id={`${id}-passage`} section={selectedSection} passageRef={passageRef}>{readerQuestions(true)}</PassagePane> : null}>
            {extraction.status === "success" ? (
              <>
                {/* Before the first lesson the orientation sits above the outline; afterwards it opens from the toolbar. */}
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
                {paper && synthesisOpen && !recheckPending && !recheckResultOpen && <PaperSynthesis
                  key={paper.id}
                  paperId={paper.id}
                  synthesis={progress.synthesis}
                  unlock={synthesisGate}
                  onChange={updateSynthesis}
                  ensureSaved={workspace.flush}
                  onClose={closeSynthesis}
                />}
                {paper && !panelOpen && (recheck.kind === "due" || recheckResultOpen) && renderRecheck(paper.id)}
                {paper && sections.length > 0 && !panelOpen && (
                  <div className={styles.questionGenerator}>
                    {focusedReaderStandalone && readerQuestions(false)}
                    {/* The step bar belongs to older reading guides; beginner lessons have their own. */}
                    {guide && !guide.beginner && <StageSteps stage={stage} />}
                    {activeView === "guide" && !guide?.beginner && !guideError && (stage === "PREVIEW" || (!guide && !historyLoading && !historyError)) && (
                      <div className={styles.startCard}>
                        <h2>{guide ? "Your saved guide is ready" : "Learn this section step by step"}</h2>
                        <p>{guide ? "Open it to pick up where you left off." : "Build the background, learn the vocabulary, read the paper, then apply what you learned."}</p>
                        <button type="button" className={styles.generateButton} disabled={!selectedSection} aria-disabled={busy || historyLoading || undefined} onClick={() => void handleGuideGeneration()}>{isGeneratingGuide ? "Preparing lesson…" : guide ? "Open saved guide" : "Prepare lesson"}</button>
                      </div>
                    )}
                    {/* Beginner lessons replace the legacy READING-stage button, so the checkpoint starts here. */}
                    {activeView === "questions" && !hasQuestions && stage !== "NEXT_SECTION" && (
                      <div className={styles.startCard}>
                        <h2>{unitFlowEnabled ? "Apply what you learned" : "Check your understanding"}</h2>
                        <p>Four open questions about this section. Answer in your own words and get feedback based on the paper.</p>
                        {canStartCheckpoint
                          ? !questionError && <button type="button" className={styles.generateButton} disabled={!selectedSection} aria-disabled={busy || historyLoading || undefined} onClick={() => void handleQuestionGeneration()}>{isGenerating ? "Preparing questions…" : unitFlowEnabled ? "Start application questions" : questionSet ? "Open checkpoint" : "Start checkpoint"}</button>
                          : <><p className={styles.flowInstruction}>Start with the unit lesson. Application questions open after the paper step.</p><button type="button" className={styles.textButton} onClick={() => setActiveView("guide")}>Go to the lesson</button></>}
                      </div>
                    )}
                    {(isGeneratingGuide || isGenerating) && (
                      <div className={styles.generationRunning}>
                        <ThinkingOrbs label={isGeneratingGuide ? GUIDE_THINKING : QUESTIONS_THINKING} />
                        <button type="button" className={styles.retryGrade} onClick={stopGeneration}>Stop</button>
                      </div>
                    )}
                    {/* Announced by the workspace status region; this is the visible copy (T0111, F153). */}
                    {!isGeneratingGuide && !isGenerating && stoppedGeneration && <p aria-hidden="true" className={styles.flowInstruction}>{stoppedMessage(stoppedGeneration.kind, stoppedGeneration.regenerate)}</p>}
                    {/* Announced by the workspace status region, which stays mounted; this is the visible copy. */}
                    {historyLoading && <p aria-hidden="true" className={`${styles.flowInstruction} ${styles.working}`}>{HISTORY_LOADING}</p>}
                    {historyError && <p className={styles.error} role="alert">{historyError} Reopen this paper to retry loading saved versions.</p>}
                    {questionError && (
                      <div className={styles.guideError} role="alert" data-generation-error="">
                        <p>{questionError}</p>
                        {!generationErrorFinal && <button type="button" className={styles.retryGrade} aria-disabled={busy || historyLoading || undefined} onClick={() => void handleQuestionGeneration()}>Retry</button>}
                      </div>
                    )}
                    {activeView === "guide" && guideError && (
                      <div className={styles.guideError} role="alert" data-generation-error="">
                        <p>{guideError}</p>
                        {!generationErrorFinal && <button type="button" className={styles.retryGrade} aria-disabled={busy || historyLoading || undefined} onClick={() => void handleGuideGeneration()}>Retry</button>}
                      </div>
                    )}
                    {activeView === "guide" && guide?.beginner && selectedSection && guideArtifact && <BeginnerLesson
                      key={guideArtifact.id}
                      lesson={guide.beginner}
                      section={selectedSection}
                      progress={unitProgress ?? emptyBeginnerProgress()}
                      onChange={(update) => updateSection(selectedSectionId, (current) => ({ ...current, beginner: { ...current.beginner, [guideArtifact.id]: update(current.beginner?.[guideArtifact.id] ?? emptyBeginnerProgress(guide.beginner?.version === 2 ? guide.beginner.backgroundTopics?.length ?? 0 : undefined)) } }))}
                      onApply={openUnitApply}
                      hasNext={hasNextSection}
                      onContinue={() => { if (hasNextSection) openSection(sections[sectionIndex + 1].id); else updateSection(selectedSectionId, (current) => ({ ...current, beginner: { ...current.beginner, [guideArtifact.id]: { ...(current.beginner?.[guideArtifact.id] ?? emptyBeginnerProgress()), step: "reading" } } })); }}
                      onFinish={async () => { if (await workspace.flush()) router.push("/dashboard"); }}
                      passageInPane={splitActive}
                      passageRef={passageRef}
                      passageExtras={splitActive || focusedReaderStandalone ? undefined : readerQuestions(false)}
                      renderFollowUp={paper ? (context) => <AskFollowUp paperId={paper.id} section={selectedSection} context={context} onSave={saveReaderQuestion} /> : undefined}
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
                        {stage === "READING" && <button type="button" className={styles.generateButton} disabled={!selectedSection} aria-disabled={busy || historyLoading || undefined} onClick={() => void handleQuestionGeneration()}>{isGenerating ? "Opening checkpoint…" : "Start comprehension checkpoint"}</button>}
                      </section>
                    )}
                    {activeView === "questions" && unitFlowEnabled && <UnitFlowProgress step={unitAllGraded ? "feedback" : "apply"} onSelect={selectUnitStep} />}
                    {activeView === "questions" && unitFlowEnabled && unitAllGraded && questionSet && <section className={styles.startCard} aria-label="Unit feedback">
                      <h2>What you understood</h2>
                      <p>Review feedback for each paper question. You can return to any step or revise an answer.</p>
                      <ol>{questionSet.questions.map((question, index) => { const grade = answers[question.id]?.challengedGrade ?? answers[question.id]?.grade; return <li key={question.id}><button type="button" className={styles.textButton} onClick={() => setQuestionIndex(() => index)}>Question {index + 1}: {grade?.score ?? 0}/{grade?.maxScore ?? 5} · {question.type}</button></li>; })}</ol>
                      <button type="button" className={styles.generateButton} onClick={() => hasNextSection ? openSection(sections[sectionIndex + 1].id) : router.push(paper ? paperHref(paper.id) : "/dashboard/papers")}>{hasNextSection ? "Continue to next unit" : "Back to course"}</button>
                    </section>}
                    {activeView === "questions" && hasQuestions && questionSet && (
                      <section className={styles.questionSet} aria-label="Generated comprehension questions">
                        {(() => {
                          const question = questionSet.questions[questionIndex];
                          const answer = answers[question.id] ?? EMPTY_ANSWER;
                          const isSaved = answer.submitted !== null && answer.submitted === answer.draft;
                          const isCurrentGrade = answer.grade !== null && answer.gradedAnswer === answer.draft;
                          const grade = isCurrentGrade ? answer.grade : null;
                          // Outside the article's atomic live region, and reset by a new grade.
                          const followUp = grade && paper && selectedSection && (grade.missingConcepts.length > 0 || grade.misconceptions.length > 0)
                            ? <div className={styles.checkpointFollowUp}><AskFollowUp key={`${question.id}:${answer.gradedAnswer}`} paperId={paper.id} section={selectedSection} context={{ kind: "checkpoint", label: checkpointFollowUpLabel(question.question, grade.missingConcepts, grade.misconceptions) }} onSave={saveReaderQuestion} /></div>
                            : null;
                          // Feedback is flaggable once its attempt is saved and has a stable ID.
                          const feedbackAttemptId = grade && paper && selectedSection
                            ? findGradedAttemptId(savedAttempts, { paperId: paper.id, sectionId: selectedSection.id, question: question.question, answer: answer.gradedAnswer })
                            : null;
                          // Outside the article's atomic live region, so opening a flag doesn't re-announce the question.
                          const flags = questionArtifact
                            ? <div className={styles.checkpointFlags}>
                              <ContentFlag key={`question:${questionArtifact.id}:${questionIndex}`} itemKind="checkpoint_question" sourceId={questionArtifact.id} itemIndex={questionIndex} label="question" />
                              {feedbackAttemptId && <ContentFlag key={`feedback:${feedbackAttemptId}`} itemKind="grading_feedback" sourceId={feedbackAttemptId} label="feedback" />}
                            </div>
                            : null;
                          // T0033: the saved attempt holds any challenge; its re-grade is the score of record.
                          const attempt = grade && paper && selectedSection
                            ? findAttemptForAnswer(savedAttempts, { attemptId: answer.attemptId, paperId: paper.id, sectionId: selectedSection.id, question: question.question, answer: answer.gradedAnswer ?? "" })
                            : null;
                          const challenge = attempt?.challenge?.status === "complete" ? attempt.challenge : null;
                          const recordGrade = attempt ? attemptGradeOfRecord(attempt) : grade;
                          const challengePanel = grade && selectedSection
                            ? <div className={styles.checkpointChallenge}>
                              <CheckpointRubricEvidence rubric={question.gradingRubric} section={selectedSection} />
                              <GradeChallenge
                                key={`${question.id}:${answer.gradedAnswer}`}
                                challenge={attempt ? challengeView(attempt.challenge, attempt.grade) : null}
                                unavailable={attempt ? null
                                  : attemptsLoading ? "Loading your saved answers…"
                                  : answer.persistence === "failed" ? "Save this answer (Retry saving) to be able to challenge its grade."
                                  : "The grade can be challenged once this answer is saved."}
                                onSubmit={(reason) => attempt ? challengeCheckpointGrade(attempt.id, question.id, reason) : Promise.resolve("Save this answer before challenging its grade.")}
                              />
                            </div>
                            : null;

                          return (<>
                            <article className={styles.generatedQuestion} aria-live="polite" aria-atomic="true">
                              <div className={styles.questionMeta}>
                                <span>Question {questionIndex + 1} of {questionSet.questions.length}</span>
                                <span>{question.type}</span>
                                <span>{question.difficulty}</span>
                              </div>
                              <p className={styles.questionText}><PassageText text={question.question} /></p>
                              {question.hint && <details className={styles.questionHint}><summary>Show hint</summary><p><PassageText text={question.hint} /></p></details>}
                              <form
                                className={styles.answerForm}
                                onSubmit={(event) => {
                                  event.preventDefault();
                                  // The button is aria-disabled (still focusable) while grading or once graded.
                                  if (answer.isGrading || isCurrentGrade) return;
                                  void gradeAnswer(question, answer.draft);
                                }}
                              >
                                <label htmlFor={`${id}-answer-${question.id}`}>Your answer</label>
                                <textarea
                                  id={`${id}-answer-${question.id}`}
                                  value={answer.draft}
                                  required
                                  maxLength={ANSWER_MAX}
                                  onChange={(event) => {
                                    const draft = event.currentTarget.value;
                                    transition({ type: "ANSWER_EDITED" });
                                    updateAnswer(question.id, { draft, grade: answer.gradedAnswer === draft ? answer.grade : null, gradingError: null });
                                  }}
                                  onKeyDown={(event) => {
                                    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                                      event.preventDefault();
                                      event.currentTarget.form?.requestSubmit();
                                    }
                                  }}
                                  rows={5}
                                  placeholder="Why do you think so? Write it the way you would explain it to a friend."
                                />
                                <div className={styles.answerActions}>
                                  <span className={styles.kbdHint} aria-hidden="true"><kbd>{modKey}</kbd> <kbd>↵</kbd> submits</span>
                                  <button type="submit" className={styles.submitAnswer} aria-disabled={answer.isGrading || isCurrentGrade || undefined}>{answer.isGrading ? "Grading answer…" : isCurrentGrade ? "Feedback saved for this answer" : answer.submitted === null ? "Submit and grade" : "Grade revised answer"}</button>
                                  <span role="status" aria-live="polite" className={answer.isGrading ? styles.thinkingInline : undefined}>
                                  {answer.isGrading && <OrbDots />}
                                    {answer.isGrading ? "Grading against the paper…" : isCurrentGrade ? answer.persistence === "saving" ? "Saving…" : answer.persistence === "saved" ? "Saved" : answer.persistence === "failed" ? "Not saved" : "Feedback is ready." : isSaved ? "Submitted" : answer.submitted !== null ? "Unsubmitted changes" : ""}
                                  </span>
                                </div>
                                {answer.gradingError && (
                                  <div className={styles.gradingError} role="alert">
                                    <p>{answer.gradingError}</p>
                                    <button type="button" className={styles.retryGrade} aria-disabled={answer.isGrading || answer.submitted === null || undefined} onClick={() => { if (!answer.isGrading && answer.submitted !== null) void gradeAnswer(question, answer.submitted); }}>Retry grading</button>
                                  </div>
                                )}
                                {isCurrentGrade && answer.grade && recordGrade && (
                                  <section className={styles.gradingFeedback} aria-label="Answer feedback">
                                    <h2>Feedback · {recordGrade.score} / {recordGrade.maxScore}{challenge ? " · re-graded after your challenge" : ""}</h2>
                                    <AnswerGradeDetails key={`${question.id}:${answer.gradedAnswer}`} grade={recordGrade} stream={streamingGrade === question.id && !challenge} onStreamed={() => setStreamingGrade(null)} />
                                    {challenge && <details className={styles.questionHint}>
                                      <summary>Original grade · {answer.grade.score} / {answer.grade.maxScore}</summary>
                                      <AnswerGradeDetails grade={answer.grade} />
                                    </details>}
                                  </section>
                                )}
                                {isCurrentGrade && answer.persistenceError && answer.grade && (
                                  <div className={styles.gradingError} role="alert">
                                    <p>{answer.persistenceError}</p>
                                    <button type="button" className={styles.retryGrade} aria-disabled={answer.persistence === "saving" || undefined} onClick={() => {
                                      const grade = answer.grade;
                                      if (answer.persistence === "saving") return;
                                      if (grade) void saveCompletedAttempt(question, answer.gradedAnswer ?? answer.submitted ?? answer.draft, grade);
                                    }}>Retry saving</button>
                                  </div>
                                )}
                              </form>
                              <nav className={styles.questionNavigation} aria-label="Question navigation">
                                <button type="button" disabled={questionIndex === 0} onClick={() => setQuestionIndex((current) => current - 1)}>← Previous</button>
                                <span>Question {questionIndex + 1} of {questionSet.questions.length}</span>
                                <button type="button" disabled={questionIndex === questionSet.questions.length - 1} onClick={() => setQuestionIndex((current) => current + 1)}>Next →</button>
                              </nav>
                            </article>
                            {flags}
                            {challengePanel}
                            {followUp}
                          </>);
                        })()}
                      </section>
                    )}
                    {activeView === "questions" && !unitFlowEnabled && stage === "CHECKPOINT" && questionSet && questionSet.questions.every((question) => {
                      const answer = answers[question.id];
                      return answer?.grade !== null && answer?.grade !== undefined && answer.gradedAnswer === answer.draft;
                    }) && (
                      <button type="button" className={styles.generateButton} onClick={() => transition({ type: "CHECKPOINT_COMPLETE" })}>View section feedback</button>
                    )}
                    {activeView === "questions" && !unitFlowEnabled && stage === "FEEDBACK" && <button type="button" className={styles.generateButton} onClick={() => transition({ type: "REVIEW_FEEDBACK" })}>Review section</button>}
                    {activeView === "questions" && !unitFlowEnabled && stage === "REVIEW" && <button type="button" className={styles.generateButton} onClick={() => {
                      if (hasNextSection) openSection(sections[sectionIndex + 1].id);
                      else transition({ type: "ADVANCE_SECTION", hasNextSection: false });
                    }}>{hasNextSection ? "Continue to next section" : "Finish paper"}</button>}
                    {stage === "NEXT_SECTION" && (
                      <section className={styles.completion} aria-labelledby={`${id}-complete-heading`}>
                        <h2 id={`${id}-complete-heading`}>Paper complete.</h2>
                        {paperResults?.questionsAnswered ? <p>{paperResults.questionsAnswered} saved answer{paperResults.questionsAnswered === 1 ? "" : "s"} · {paperResults.averageScorePercent}% average</p> : null}
                        {paperResults && paperResults.conceptsNeedingReview.length > 0 && <p><strong>Worth revisiting:</strong> <PassageText text={paperResults.conceptsNeedingReview.join(", ")} /></p>}
                        <div className={styles.completionActions}>
                          <button type="button" className={styles.generateButton} onClick={() => { if (paper) setSynthesisPaperId(paper.id); }}>{synthesisStarted ? "Continue paper synthesis" : "Start paper synthesis"}</button>
                          <Link className={styles.retryGrade} href="/dashboard/results">See your results</Link>
                          {paper && <Link className={styles.retryGrade} href={paperSummaryHref(paper.id)}>Your paper summary</Link>}
                          <button type="button" className={styles.retryGrade} onClick={startAnotherPaper}>Start another paper</button>
                        </div>
                      </section>
                    )}
                    {activeView === "questions" && questionSet?.researchQuestions && <section className={styles.researchQuestions} aria-label="Proposed research questions">
                      <details><summary>Advanced: proposed research questions</summary>
                      <p>Proposals grounded in {questionSet.sourceSection.title}{paper?.metadata?.fullTextAvailable === false ? " (abstract only)" : ""}.</p>
                      {questionSet.researchQuestions.length === 0 && <p>No explicit research gap was supported by this section. Try the discussion, limitations, or conclusion section.</p>}
                      {questionSet.researchQuestions.map((question) => <article key={question.question}>
                        <h3><PassageText text={question.question} /></h3><p><PassageText text={question.rationale} /></p><p><strong>Research gap:</strong> <PassageText text={question.researchGap} /></p>
                        <blockquote><PassageText text={question.sourceEvidence} /></blockquote><p>Source: {question.sourceSection.title}</p>
                      </article>)}
                    </details></section>}
                    {activeView === "guide" && !guide?.beginner && <details className={styles.textFallback}>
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
                  </div>
                )}
              </>
            ) : (
              <p className={styles.extractionError} role="alert">
                {extraction.error.message}
              </p>
            )}
            </SplitReader>
            </ContentFlagsProvider>
          </section>
        )}
        {!extraction && selectedFile && <section className={styles.emptyLearning} aria-label="Learning workspace"><h2>Extract the paper to continue</h2></section>}
        </div>
        </div>
        <PaperDetailsPanel
          paper={paper}
          sectionLabel={selectedSection ? `${selectedSection.title} · ${sectionIndex + 1} of ${sections.length}` : null}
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
        />
      </div>
    );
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
    activePaperId={paper?.id ?? null}
    onNewPaper={startAnotherPaper}
    onRetry={() => void workspace.refreshLibrary()}
    streak={{ count: activityCalendar.currentStreak, answeredToday: activityCalendar.answeredToday, loading: attemptsLoading }}
    feedbackUrl={feedbackUrl}
    researchEnabled={researchEnabled}
  />;
  if (view.name === "research") return <div className={styles.researchNav} data-research-nav="">{sidebar}</div>;
  return (
    <div className={styles.dashboardLayout}>
      {sidebar}
      <main ref={mainRef} id="main-content" tabIndex={-1} className={styles.dashboardMain}>
        {/* Stays mounted across views, so opening a paper and loading its saved versions are announced (T0105). */}
        <p role="status" className={styles.visuallyHidden}>{paperOpening ? PAPER_OPENING : view.name === "unit" && historyLoading ? HISTORY_LOADING : ""}</p>
        <div key={view.name === "paper" || view.name === "unit" ? `paper-${view.paperId}` : view.name === "summary" ? `${view.name}-${view.paperId}` : view.name} className={styles.viewEnter}>
          {notice && <p className={styles.saveNotice} role="status">{notice}</p>}
          {workspace.recoveryWarning && <p role="alert" className={styles.error}>{workspace.recoveryWarning}</p>}
          {pdfError && <p className={styles.error} role="alert">{pdfError}</p>}
          {error && <p id={errorId} className={styles.error} role="alert">{error}</p>}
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

const STAGE_STEPS: { label: string; stages: LearningStage[] }[] = [
  { label: "Guide", stages: ["PREVIEW"] },
  { label: "Read", stages: ["READING"] },
  { label: "Answer", stages: ["CHECKPOINT"] },
  { label: "Review", stages: ["FEEDBACK", "REVIEW"] },
];

/** Shows where the student is in the application-controlled section flow; it never changes the stage itself. */
function StageSteps({ stage }: { stage: LearningStage }) {
  const currentStep = stage === "NEXT_SECTION" ? STAGE_STEPS.length : STAGE_STEPS.findIndex(({ stages }) => stages.includes(stage));
  return (
    <div className={styles.stageProgress}>
      <ol className={styles.stageSteps} aria-label="Steps for this section">
        {STAGE_STEPS.map(({ label }, index) => (
          <li key={label} data-state={index < currentStep ? "past" : index === currentStep ? "current" : "upcoming"} aria-current={index === currentStep ? "step" : undefined}>{label}</li>
        ))}
      </ol>
    </div>
  );
}

function researchSection(paper: PaperWorkspace) {
  const eligible = paper.sections.filter((section) => section.content.trim().length > 0 && section.content.length <= 100_000 && !isBackMatterTitle(section.title));
  return eligible.find((section) => /limitation|discussion|conclusion|future/i.test(section.title))
    ?? eligible.find((section) => /introduction/i.test(section.title))
    ?? eligible.find((section) => !/front matter|reference|bibliography/i.test(section.title));
}

/** The grade's feedback. A new grade's feedback writes itself out first; the concept lists follow once it has. */
function AnswerGradeDetails({ grade, stream = false, onStreamed }: { grade: AnswerGrade; stream?: boolean; onStreamed?: () => void }) {
  const [written, setWritten] = useState(!stream);
  return (<>
    {/* Streams as plain words; once written, the feedback shows with its math rendered (T0104). */}
    {written || !stream ? <p><PassageText text={grade.feedback} /></p> : <StreamText text={grade.feedback} play onDone={() => { setWritten(true); onStreamed?.(); }} />}
    {written && <div className={styles.feedbackColumns} data-settle="">
      <div><h3>Correct concepts</h3>{grade.correctConcepts.length ? <ul>{grade.correctConcepts.map((concept, index) => <li key={`correct-${index}`}><PassageText text={concept} /></li>)}</ul> : <p>None identified yet.</p>}</div>
      <div><h3>Missing concepts</h3>{grade.missingConcepts.length ? <ul>{grade.missingConcepts.map((concept, index) => <li key={`missing-${index}`}><PassageText text={concept} /></li>)}</ul> : <p>None identified.</p>}</div>
      <div><h3>Misconceptions</h3>{grade.misconceptions.length ? <ul>{grade.misconceptions.map((concept, index) => <li key={`misconception-${index}`}><PassageText text={concept} /></li>)}</ul> : <p>None identified.</p>}</div>
    </div>}
  </>);
}

function GuideItem({ item }: { item: { text: string; sourceEvidence: string } }) {
  return <>{item.text}<details className={styles.guideEvidence}><summary>Source evidence</summary><blockquote>{item.sourceEvidence}</blockquote></details></>;
}

/** Three softly orbiting points shown only while an AI request (guide, questions, grading) is in flight. */
function OrbDots() {
  return <span className={styles.orbs} aria-hidden="true"><span /><span /><span /></span>;
}

const GUIDE_THINKING = "Preparing your lesson…";
const PAPER_OPENING = "Opening paper…";
const HISTORY_LOADING = "Loading saved versions…";
const QUESTIONS_THINKING = "Writing questions based on this section…";

/** The visible copy of a long request's status; the paper view's status region announces the same words. */
function ThinkingOrbs({ label }: { label: string }) {
  return <p aria-hidden="true" className={styles.thinking}><OrbDots />{label}</p>;
}

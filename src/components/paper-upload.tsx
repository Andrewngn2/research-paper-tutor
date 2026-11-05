"use client";

import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import { z } from "zod";
import { formatFileSize, validatePaperFile } from "../lib/paper-file";
import { extractPaper, type PaperExtractionResult } from "../lib/pdf-extraction";
import { AnswerGradeSchema, type AnswerGrade } from "../lib/grading";
import type { Question } from "../lib/questions";
import { transitionLearningStage, type LearningStage } from "../lib/learning-flow";
import { SavedAttemptSchema, type SavedAttempt } from "../lib/attempts";
import { summarizePaperAttempts } from "../lib/paper-results";
import { createAuthBrowserClient } from "../lib/supabase-auth";
import { emptySectionProgress, emptyWorkspaceAnswer, MAX_ORIGINAL_PDF_BYTES, PAPER_PDF_BUCKET, type WorkspaceAnswer, type PaperWorkspace } from "../lib/paper-workspaces";
import { GenerationHistorySchema, GenerationResponseSchema, type GenerationArtifact } from "../lib/generation-cache";
import { generationRecoveryKey, readPendingGeneration, shouldRetainPendingGeneration, type PendingGeneration } from "../lib/workspace-recovery";
import { usePaperWorkspace, readApiResponse, requireSignedInResponse } from "./use-paper-workspace";
import PdfViewer from "./pdf-viewer";
import styles from "./paper-upload.module.css";
import { normalizeArxivInput, parseArxivUrl } from "../lib/arxiv-url";
import type { ArxivProgress } from "../lib/arxiv-stream";

type AnswerActivity = { isGrading: boolean; gradingError: string | null; persistenceError: string | null; saving: boolean };
type LocalAnswer = Omit<WorkspaceAnswer, "persistence"> & Omit<AnswerActivity, "saving"> & { persistence: "idle" | "saving" | "saved" | "failed" };
const NO_ARTIFACTS: GenerationArtifact[] = [];
const EMPTY_ACTIVITY: AnswerActivity = { isGrading: false, gradingError: null, persistenceError: null, saving: false };
const EMPTY_ANSWER: LocalAnswer = { ...emptyWorkspaceAnswer(), isGrading: false, gradingError: null, persistenceError: null };
const PdfUploadSchema = z.object({ path: z.string(), token: z.string() });
const ARXIV_PROGRESS: Record<ArxivProgress, string> = {
  metadata: "Retrieving paper metadata…", html: "Extracting arXiv HTML…", latex: "Checking LaTeX source…", pdf: "Extracting the PDF fallback…", saving: "Saving your paper…",
};

export default function PaperUpload() {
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
  const arxivController = useRef<AbortController | null>(null);
  useEffect(() => () => arxivController.current?.abort(), []);
  const [paperOpening, setPaperOpening] = useState(false);
  const [answerActivity, setAnswerActivity] = useState<Record<string, AnswerActivity>>({});
  const [isGenerating, setIsGenerating] = useState(false);
  const [guideError, setGuideError] = useState<string | null>(null);
  const [questionError, setQuestionError] = useState<string | null>(null);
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
  const [loadedArtifacts, setArtifacts] = useState<GenerationArtifact[]>([]);
  // Loading state is derived from which section's saved history has finished loading.
  const [historyStatus, setHistoryStatus] = useState<{ key: string | null; error: string | null }>({ key: null, error: null });
  const pdfUrlRef = useRef<string | null>(null);
  const [olderGuides, setOlderGuides] = useState<number | null>(null);
  const [olderQuestions, setOlderQuestions] = useState<number | null>(null);
  const extractionRequest = useRef(0);
  const questionGenerationRequest = useRef(0);
  const guideGenerationRequest = useRef(0);
  const gradingSession = useRef(0);
  const pendingOperations = useRef(new Map<string, PendingGeneration>());
  const id = useId();
  const fileInputId = `${id}-paper`;
  const descriptionId = `${id}-description`;
  const selectionId = `${id}-selection`;
  const errorId = `${id}-error`;
  const controlLabel = selectedFile || paper ? "Choose another paper" : "Choose a paper";
  const describedBy = `${descriptionId} ${selectionId}${error ? ` ${errorId}` : ""}`;
  const sections = paper?.sections ?? [];
  const selectedSectionId = progress.sectionId ?? sections[0]?.id ?? "";
  const selectedSection = sections.find(({ id }) => id === selectedSectionId) ?? sections[0];
  const sectionProgress = progress.sections[selectedSectionId] ?? emptySectionProgress();
  const { stage, questionIndex, activeView } = sectionProgress;
  const historyKey = paper?.id && selectedSectionId ? JSON.stringify([paper.id, selectedSectionId, sectionProgress.guideId ?? null, sectionProgress.questionSetId ?? null]) : null;
  const historyLoading = historyKey !== null && historyStatus.key !== historyKey;
  const historyError = historyKey !== null && historyStatus.key === historyKey ? historyStatus.error : null;
  const artifacts = historyKey ? loadedArtifacts : NO_ARTIFACTS;
  const guideArtifact = artifacts.find((item) => item.id === sectionProgress.guideId && item.kind === "guide");
  const questionArtifact = artifacts.find((item) => item.id === sectionProgress.questionSetId && item.kind === "questions");
  const guide = guideArtifact?.kind === "guide" ? guideArtifact.content : null;
  const questionSet = questionArtifact?.kind === "questions" ? questionArtifact.content : null;
  const sectionIndex = selectedSection ? sections.findIndex(({ id }) => id === selectedSection.id) : -1;
  const hasNextSection = sectionIndex >= 0 && sectionIndex < sections.length - 1;
  const selectedPaperId = paper?.id ?? null;
  const paperResults = selectedPaperId ? summarizePaperAttempts(savedAttempts, selectedPaperId) : null;
  const hasQuestions = questionSet !== null && ["CHECKPOINT", "FEEDBACK", "REVIEW"].includes(stage);
  const currentQuestion = hasQuestions ? questionSet.questions[questionIndex] : null;
  const answers: Record<string, LocalAnswer> = Object.fromEntries(Object.entries(sectionProgress.answers).map(([key, answer]) => {
    const activity = answerActivity[key] ?? EMPTY_ACTIVITY;
    return [key, { ...answer, isGrading: activity.isGrading, gradingError: activity.gradingError, persistenceError: activity.persistenceError, persistence: activity.saving ? "saving" : answer.persistence }];
  }));
  const busy = paperOpening || isExtracting || pdfSaving || isGenerating || isGeneratingGuide || Object.values(answerActivity).some((item) => item.isGrading || item.saving);

  /** Owns the object URL for the selected PDF; the previous URL is revoked on every change. */
  function replaceSelectedFile(file: File | null) {
    if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
    pdfUrlRef.current = file ? URL.createObjectURL(file) : null;
    setSelectedFile(file);
    setPdfUrl(pdfUrlRef.current);
  }
  useEffect(() => () => { if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current); pdfUrlRef.current = null; }, []);

  function setActiveView(view: "guide" | "questions") { updateSection(selectedSectionId, (current) => ({ ...current, activeView: view })); }
  function setQuestionIndex(update: (current: number) => number) { updateSection(selectedSectionId, (current) => ({ ...current, questionIndex: update(current.questionIndex) })); }
  function transition(action: Parameters<typeof transitionLearningStage>[1]) { updateSection(selectedSectionId, (current) => ({ ...current, stage: transitionLearningStage(current.stage, action) })); }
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
    const label = attemptId ? "this saved attempt" : "all saved attempts in your account, including attempts for other papers";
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
      setDeleteFeedback(attemptId ? "Saved attempt deleted." : `${result.deletedCount} saved attempt${result.deletedCount === 1 ? "" : "s"} deleted from your account.`);
      await refreshAttempts();
    } catch (deletionError: unknown) {
      setDeleteError(deletionError instanceof Error ? deletionError.message : "Saved attempts could not be deleted. Try again.");
    } finally {
      setDeletingAttemptId(null);
      setDeletingAllAttempts(false);
    }
  }

  async function saveCompletedAttempt(question: Question, answerText: string, grade: AnswerGrade) {
    if (!selectedSection || !paper) return;
    const session = gradingSession.current;
    updateAnswer(question.id, { saving: true, persistenceError: null });
    try {
      await readApiResponse(await fetch("/api/attempts", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paper: { id: paper.id, filename: paper.filename }, section: { id: selectedSection.id, title: selectedSection.title, order: selectedSection.order }, question: question.question, answer: answerText, grade }),
      }));
      if (session !== gradingSession.current) return;
      updateAnswer(question.id, { persistence: "saved", saving: false, persistenceError: null });
      await refreshAttempts();
    } catch (saveError) {
      if (session !== gradingSession.current) return;
      updateAnswer(question.id, { persistence: "failed", saving: false, persistenceError: saveError instanceof Error ? saveError.message : "The attempt could not be saved. Retry saving without grading again." });
    }
  }

  async function gradeAnswer(question: Question, answerText: string) {
    if (!selectedSection || !paper) return;
    const session = gradingSession.current;
    const existing = answers[question.id];
    if (existing?.grade && existing.gradedAnswer === answerText) {
      if (existing.persistence !== "saved") await saveCompletedAttempt(question, answerText, existing.grade);
      return;
    }
    updateAnswer(question.id, { draft: answerText, submitted: answerText, grade: null, gradedAnswer: null, gradingError: null, isGrading: true, persistence: "idle" });
    try {
      const result = await readApiResponse(await fetch("/api/grade", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: question.question, gradingRubric: question.gradingRubric, sourceSection: selectedSection, answer: answerText }),
      }));
      if (session !== gradingSession.current) return;
      const parsed = AnswerGradeSchema.safeParse(result);
      if (!parsed.success || parsed.data.maxScore !== question.gradingRubric.length) throw new Error("The grading result could not be read. Try grading again.");
      updateAnswer(question.id, { grade: parsed.data, gradedAnswer: answerText, gradingError: null, isGrading: false });
      await saveCompletedAttempt(question, answerText, parsed.data);
    } catch (gradingError) {
      if (session !== gradingSession.current) return;
      updateAnswer(question.id, { gradingError: gradingError instanceof Error ? gradingError.message : "Grading could not be completed.", isGrading: false });
    }
  }

  function invalidateRequests() {
    extractionRequest.current += 1;
    questionGenerationRequest.current += 1;
    guideGenerationRequest.current += 1;
    gradingSession.current += 1;
    setAnswerActivity({});
    setIsGenerating(false);
    setIsGeneratingGuide(false);
    setGuideError(null);
    setQuestionError(null);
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
      const client = createAuthBrowserClient();
      if (!client) throw new Error("PDF storage is unavailable. Your extracted text and learning work are still saved.");
      const upload = PdfUploadSchema.parse(await readApiResponse(await fetch(`/api/papers/${loaded.id}/pdf/upload`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filename: file.name, size: file.size }),
      })));
      // Finalization also recovers an upload whose previous success response was lost.
      await client.storage.from(PAPER_PDF_BUCKET).uploadToSignedUrl(upload.path, upload.token, file, { contentType: "application/pdf" });
      await readApiResponse(await fetch(`/api/papers/${loaded.id}/pdf/complete`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: upload.path }),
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
      setNotice(saved.duplicate ? "This paper was already in your library. Its saved guides, questions, and progress have been restored." : "Paper saved to your private library. Guides and questions will be reused when you return.");
      if (storeOriginal && !saved.paper.hasPdf) await saveOriginalPdf(saved.paper, selectedFile);
    } catch (saveError) { setError(saveError instanceof Error ? saveError.message : "The paper could not be saved. Retry saving before generating a guide."); }
    finally { if (request === extractionRequest.current) setIsExtracting(false); }
  }

  async function handleArxivImport() {
    if (busy || arxivController.current) return;
    const url = normalizeArxivInput(arxivUrl);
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
      setNotice(saved.paper.metadata?.fullTextAvailable ? "Paper imported. Questions are grounded in the selected section." : "Abstract-only analysis: full text was unavailable. Upload a readable PDF for fuller coverage.");
      if (!saved.duplicate) {
        const section = researchSection(saved.paper);
        if (section) {
          updateProgress((current) => ({ ...current, sectionId: section.id }));
          await generate("questions", false, saved.paper);
        } else setError("No section is short enough for question generation. The extracted text is available for reading.");
      }
    } catch (reason) {
      if (controller.signal.aborted) setNotice("Import cancelled. A paper already saved by the server remains in your library.");
      else setArxivError(reason instanceof Error ? reason.message : "The arXiv paper could not be retrieved.");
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
      setNotice("Saved paper opened. Reading saved guides and questions does not use AI tokens.");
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

  function selectSection(sectionId: string) {
    if (busy) return;
    invalidateRequests();
    setArtifacts([]);
    updateProgress((current) => ({ ...current, sectionId }));
    setError(null);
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
        let all = [...guides.artifacts, ...questions.artifacts];
        const missing = [sectionProgress.guideId, sectionProgress.questionSetId].filter((value): value is string => Boolean(value && !all.some(({ id }) => id === value)));
        for (const artifactId of missing) {
          const path = artifactId === sectionProgress.guideId ? "guides" : "questions";
          const history = GenerationHistorySchema.parse(await readApiResponse(await fetch(`/api/${path}?${query}&artifactId=${artifactId}`, { cache: "no-store" })));
          all = [...all, ...history.artifacts];
        }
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

  async function loadOlderVersions(kind: "guide" | "questions") {
    const beforeVersion = kind === "guide" ? olderGuides : olderQuestions;
    if (!paper || !selectedSection || !beforeVersion) return;
    const session = gradingSession.current;
    try {
      const query = new URLSearchParams({ paperId: paper.id, sectionId: selectedSection.id, beforeVersion: String(beforeVersion) });
      const history = GenerationHistorySchema.parse(await readApiResponse(await fetch(`/api/${kind === "guide" ? "guides" : "questions"}?${query}`, { cache: "no-store" })));
      if (session !== gradingSession.current) return;
      setArtifacts((current) => [...current, ...history.artifacts.filter((item) => !current.some(({ id }) => id === item.id))]);
      if (kind === "guide") setOlderGuides(history.nextBeforeVersion); else setOlderQuestions(history.nextBeforeVersion);
    } catch (loadError) { setHistoryStatus((current) => ({ ...current, error: loadError instanceof Error ? loadError.message : "Older versions could not be loaded." })); }
  }

  async function generate(kind: "guide" | "questions", regenerate = false, imported?: PaperWorkspace) {
    const targetPaper = imported ?? paper;
    const targetSection = imported ? researchSection(imported) : selectedSection;
    if (!targetPaper || !targetSection || !workspace.userId || (!imported && (busy || historyLoading))) return;
    if (regenerate && !window.confirm(`Generate a new ${kind === "guide" ? "guide" : "question set"}? This uses AI allowance. Existing versions and answers will remain saved.`)) return;
    const requests = kind === "guide" ? guideGenerationRequest : questionGenerationRequest;
    const request = ++requests.current;
    const setGenerating = kind === "guide" ? setIsGeneratingGuide : setIsGenerating;
    const key = generationRecoveryKey(workspace.userId, targetPaper.id, targetSection.id, kind);
    let operation = pendingOperations.current.get(key) ?? null;
    if (!operation) { try { operation = readPendingGeneration(localStorage.getItem(key)); } catch { /* In-memory recovery is still available. */ } }
    if (!operation || regenerate) operation = { requestId: crypto.randomUUID(), regenerate };
    pendingOperations.current.set(key, operation);
    try { localStorage.setItem(key, JSON.stringify(operation)); } catch { setNotice("Keep this tab open until generation is saved; this browser could not store its retry information."); }
    setGenerating(true);
    setGuideError(null);
    setQuestionError(null);
    try {
      const response = await fetch(`/api/${kind === "guide" ? "guides" : "questions"}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paperId: targetPaper.id, sectionId: targetSection.id, ...operation }),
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
        throw new Error(typeof result === "object" && result !== null && "error" in result && typeof result.error === "string" ? result.error : "Generation could not finish. Retry the same request to recover saved work.");
      }
      const saved = GenerationResponseSchema.parse(result);
      pendingOperations.current.delete(key);
      try { localStorage.removeItem(key); } catch { /* The server also recognizes the completed request. */ }
      setArtifacts((current) => [saved.artifact, ...current.filter(({ id }) => id !== saved.artifact.id)]);
      updateSection(targetSection.id, (current) => kind === "guide"
        ? { ...current, guideId: saved.artifact.id, activeView: "guide", stage: current.stage === "PREVIEW" ? "READING" : current.stage }
        : { ...current, questionSetId: saved.artifact.id, activeView: "questions", questionIndex: 0, stage: "CHECKPOINT" });
      setNotice(saved.reused ? "Loaded the saved version. No new AI generation was needed." : "New version generated and saved. Reopening it will not generate it again.");
    } catch (generationError) {
      if (request !== requests.current) return;
      const message = generationError instanceof Error ? generationError.message : "Generation could not finish. Retry to recover your result.";
      if (kind === "guide") setGuideError(message); else setQuestionError(message);
    } finally { if (request === requests.current) setGenerating(false); }
  }

  function handleGuideGeneration() { return generate("guide"); }
  function handleQuestionGeneration() { return generate("questions"); }
  function startAnotherPaper() {
    arxivInputRef.current?.scrollIntoView({ block: "center" });
    arxivInputRef.current?.focus({ preventScroll: true });
  }

  const importing = isImporting && !isGenerating;
  const generatingAfterImport = isImporting && isGenerating;
  const paperTitle = paper?.metadata?.title ?? paper?.filename ?? selectedFile?.name ?? null;
  const saveProblem = workspace.saveStatus === "failed" || workspace.saveStatus === "conflict";
  const saveLabel = workspace.saveStatus === "saved" ? "All changes saved to your account" : workspace.saveStatus === "saving" ? "Saving your progress…" : workspace.saveStatus === "conflict" ? "Conflicting saved versions" : workspace.saveStatus === "failed" ? "Save failed" : "";

  return (
    <div className={styles.upload}>
      <section className={styles.arxivInput} aria-labelledby={`${id}-arxiv-heading`}>
        <p className={styles.eyebrow}>{paper ? "Add another paper" : "Start with a paper link"}</p>
        <h2 id={`${id}-arxiv-heading`}>Explore an arXiv paper</h2>
        <form noValidate onSubmit={(event) => { event.preventDefault(); void handleArxivImport(); }}>
          <label htmlFor={`${id}-arxiv-url`}>arXiv link or ID</label>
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
              disabled={busy}
              placeholder="https://arxiv.org/abs/2401.12345"
              aria-describedby={`${id}-arxiv-help${arxivError ? ` ${id}-arxiv-error` : ""}`}
              aria-invalid={arxivError ? true : undefined}
            />
            <button className={styles.extractButton} disabled={busy} type="submit">{importing ? "Importing…" : "Analyze paper"}</button>
          </div>
          <p id={`${id}-arxiv-help`} className={styles.description}>Paste an abstract, PDF, or HTML link, or just the ID (for example 2401.12345). We retrieve the paper’s text and prepare questions grounded in one of its sections.</p>
          {arxivError && <p id={`${id}-arxiv-error`} className={styles.error} role="alert">{arxivError}</p>}
        </form>
        {(importing || generatingAfterImport) && (
          <div className={styles.importStatus}>
            <p role="status" aria-live="polite" className={styles.working}>{isGenerating ? "Paper imported. Generating questions grounded in a selected section…" : arxivProgress ? ARXIV_PROGRESS[arxivProgress] : "Retrieving the paper from arXiv…"}</p>
            {arxivProgress && arxivProgress !== "saving" && <button type="button" className={styles.retryGrade} onClick={() => arxivController.current?.abort()}>Cancel import</button>}
          </div>
        )}
        <details className={styles.pdfFallback} open={selectedFile !== null}>
          <summary>Or upload a PDF instead</summary>
          <div className={styles.selectionRow}>
            <svg className={styles.paperIcon} viewBox="0 0 32 40" aria-hidden="true">
              <path d="M6 2h13l7 7v29H6zM19 2v7h7M11 17h10M11 23h10M11 29h7" />
            </svg>
            <div className={styles.selection}>
              <div id={selectionId} role="status" aria-live="polite" aria-atomic="true">
                {selectedFile ? (
                  <>
                    <p className={styles.filename}>{selectedFile.name}</p>
                    <p className={styles.metadata}>{formatFileSize(selectedFile.size)} · Selected in this browser</p>
                  </>
                ) : (
                  <>
                    <p className={styles.filename}>Have the PDF already?</p>
                    <p className={styles.metadata}>Select one text-based PDF research paper.</p>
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
          {selectedFile && !paper?.hasPdf && <label className={styles.pdfOptIn}><input type="checkbox" checked={storeOriginal} disabled={busy} onChange={(event) => setStoreOriginal(event.currentTarget.checked)} />Save the original PDF privately to my account so I can reopen its pages on another device (up to 20 MB).</label>}
          {paper && selectedFile && storeOriginal && !paper.hasPdf && <button type="button" className={styles.retryGrade} disabled={busy} onClick={() => void saveOriginalPdf(paper, selectedFile)}>{pdfSaving ? "Saving original PDF…" : "Save original PDF"}</button>}
          {selectedFile && !paper && (
            <button type="button" className={styles.extractButton} disabled={busy} onClick={() => void handleExtraction()}>
              {isExtracting ? "Extracting and saving…" : extraction?.status === "success" ? "Retry saving paper" : "Extract and save paper"}
            </button>
          )}
          {isExtracting && selectedFile && <p role="status" className={`${styles.description} ${styles.working}`}>Reading the PDF text in your browser and saving it to your account…</p>}
        </details>
        <p id={descriptionId} className={styles.dataDisclosure}>
          Use only public, published papers. Paper text, generated guides and questions, and your progress are saved privately to your account; saved attempts are kept for up to 90 days. Creating a guide or questions sends the selected section to Google Gemini, and grading also sends your answer. The original PDF is uploaded only if you choose to save it. <Link href="/data-handling" target="_blank" rel="noopener noreferrer">Read how your data is handled</Link>.
        </p>
      </section>
      <section className={styles.paperLibrary} aria-labelledby="paper-library-heading">
        <div className={styles.libraryHeading}><div><p className={styles.eyebrow}>Saved to your account</p><h2 id="paper-library-heading">Your paper library</h2></div><button type="button" className={styles.retryGrade} disabled={workspace.libraryLoading || busy} onClick={() => void workspace.refreshLibrary()}>Refresh library</button></div>
        {workspace.libraryLoading && <p role="status" className={styles.working}>Loading saved papers…</p>}
        {workspace.libraryError && <p role="alert" className={styles.error}>{workspace.libraryError}</p>}
        {!workspace.libraryLoading && !workspace.libraryError && workspace.papers.length === 0 && <p className={styles.libraryEmpty}>No saved papers yet. Papers you add are kept here so you can pick up where you left off.</p>}
        <ul className={styles.libraryList}>{workspace.papers.map((saved) => <li key={saved.id}><button type="button" disabled={busy} aria-current={paper?.id === saved.id ? "true" : undefined} onClick={() => void openSavedPaper(saved.id)}><strong>{saved.filename}</strong><span>{saved.hasPdf ? "PDF and learning work" : "Saved text and learning work"} · Updated {new Date(saved.updatedAt).toLocaleDateString()}</span><span className={styles.libraryAction}>{paper?.id === saved.id ? "Open now" : "Continue reading →"}</span></button></li>)}</ul>
        {workspace.nextCursor && <button type="button" className={styles.retryGrade} disabled={workspace.libraryLoading} onClick={() => void workspace.refreshLibrary(workspace.nextCursor ?? undefined)}>Load more papers</button>}
      </section>
      <div className={styles.workspaceHeading}>
        <div>
          <p className={styles.eyebrow}>Current paper</p>
          <h2>{paperTitle ?? "No paper open yet"}</h2>
          {!paper && <p>{selectedFile ? "Extract and save this PDF to start its guide and questions." : "Add a paper above or reopen one from your library. Its guide, questions, drafts, and reading position are saved to your account."}</p>}
        </div>
      </div>
      {paper && (
        <div className={saveProblem ? styles.saveProblem : styles.saveStatus} aria-live="polite">
          {saveLabel && <strong>{saveLabel}</strong>}
          {workspace.saveError && <p role="alert">{workspace.saveError}</p>}
          {workspace.saveStatus === "failed" && <button type="button" className={styles.retryGrade} onClick={() => void workspace.flush()}>Retry saving progress</button>}
          {workspace.saveStatus === "conflict" && <div className={styles.versionActions}><button type="button" className={styles.retryGrade} onClick={() => { if (window.confirm("Discard this browser’s unsaved draft and load the saved version?")) void workspace.resolveConflict(false).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "The saved version could not be loaded.")); }}>Load saved version</button><button type="button" className={styles.retryGrade} onClick={() => { if (window.confirm("Replace the other device’s saved progress with this browser’s draft?")) void workspace.resolveConflict(true).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Your draft could not be saved.")); }}>Keep this draft</button></div>}
        </div>
      )}
      {paper?.metadata && <section className={styles.paperPreview} aria-label="Paper details">
        {paper.metadata.authors.length > 0 && <p className={styles.paperAuthors}>{paper.metadata.authors.join(", ")}</p>}
        <p><strong>{paper.metadata.fullTextAvailable ? `Full text · ${paper.metadata.extractionMethod.replaceAll("_", " ")}` : "Abstract-only analysis — full text unavailable"}</strong>{paper.metadata.arxivId ? ` · arXiv:${paper.metadata.arxivId}${paper.metadata.version ?? ""}` : ""}</p>
        {paper.metadata.abstract && <details open><summary>Abstract</summary><p>{paper.metadata.abstract}</p></details>}
        {paper.metadata.warnings.map((warning) => <p key={warning} role="status">{warning}</p>)}
        {paper.metadata.sourceUrl && <a href={paper.metadata.sourceUrl} target="_blank" rel="noopener noreferrer">Read the original on arXiv ↗</a>}
      </section>}
      {notice && <p className={styles.saveNotice} role="status">{notice}</p>}
      {workspace.recoveryWarning && <p role="alert" className={styles.error}>{workspace.recoveryWarning}</p>}
      {pdfError && <p className={styles.error} role="alert">{pdfError}</p>}
      {error && <p id={errorId} className={styles.error} role="alert">{error}</p>}
      {paper && <div className={styles.progressStrip} aria-label="Paper and session progress">
        <div><span>Reading</span><strong>{selectedSection ? `${selectedSection.title} · ${sectionIndex + 1}/${sections.length}` : "No section selected"}</strong></div>
        <div><span>Learning stage</span><strong>{selectedSection ? STAGE_LABELS[stage] : "—"}</strong></div>
        <div><span>Current question</span><strong>{currentQuestion && questionSet ? `${questionIndex + 1} of ${questionSet.questions.length}` : "Not started"}</strong></div>
        <div><span>Saved answers for this paper</span><strong>{attemptsLoading ? "Loading…" : attemptsError ? "Unavailable" : paperResults?.questionsAnswered ?? 0}</strong></div>
        <div><span>Average saved score</span><strong>{attemptsLoading ? "Loading…" : attemptsError ? "Unavailable" : paperResults?.questionsAnswered ? `${paperResults.averageScorePercent}%` : "—"}</strong></div>
      </div>}
      {selectedPaperId && !attemptsLoading && !attemptsError && paperResults && <div className={styles.conceptOverview} aria-label="Saved concept progress">
        <p><strong>Answered well</strong><span>{paperResults.conceptsAnsweredWell.length ? paperResults.conceptsAnsweredWell.join(", ") : "No concepts identified yet"}</span></p>
        <p><strong>Needs review</strong><span>{paperResults.conceptsNeedingReview.length ? paperResults.conceptsNeedingReview.join(", ") : "No concepts identified yet"}</span></p>
      </div>}
      <div className={styles.workspace}>
        <section className={styles.pdfPane} aria-labelledby="original-paper-heading">
          <div className={styles.paneHeader}>
            <div><p className={styles.eyebrow}>Source material</p><h2 id="original-paper-heading">Original paper</h2></div>
            {pdfUrl && <a className={styles.openPdf} href={pdfUrl} target="_blank" rel="noopener noreferrer">Open original PDF ↗</a>}
          </div>
          {pdfUrl && selectedFile ? <PdfViewer key={pdfUrl} file={selectedFile} pageNumber={progress.pdfPage} onPageChange={(pdfPage) => updateProgress((current) => ({ ...current, pdfPage }))} /> : selectedSection ? <div className={styles.sourceText}><h3>{selectedSection.title}</h3><pre className={styles.extractedText}>{selectedSection.content}</pre></div> : <p className={styles.emptyViewer}>The paper’s text or PDF pages will appear here once you add a paper.</p>}
          {(paper || selectedFile) && <p className={styles.viewerNote}>{paper?.metadata?.arxivId ? "Extracted text is shown here. Use the arXiv link above to view the original figures and formatted paper." : paper?.hasPdf ? "The original PDF is saved privately in your account." : "The original PDF is not saved. You can opt in to saving uploaded PDF pages."}</p>}
        </section>
      {extraction && (
        <section className={styles.extraction} aria-label="Paper analysis">
          {extraction.status === "success" ? (
            <>
              <div className={styles.viewButtons} role="group" aria-label="Learning views">
                <button type="button" aria-pressed={activeView === "guide"} onClick={() => setActiveView("guide")}>Guide</button>
                <button type="button" aria-pressed={activeView === "questions"} onClick={() => setActiveView("questions")}>Questions</button>
              </div>
              {paper?.metadata?.arxivId && !questionSet && <button type="button" className={styles.generateButton} disabled={busy || historyLoading || !selectedSection} onClick={() => void handleQuestionGeneration()}>Generate questions for this section</button>}
              {paper && sections.length > 0 && (
                <div className={styles.questionGenerator}>
                  <StageSteps stage={stage} sectionNumber={Math.max(sectionIndex + 1, 1)} sectionCount={sections.length} />
                  {activeView === "guide" && stage === "PREVIEW" && <p className={styles.flowInstruction}>Start with a short, source-grounded guide to this section before reading the original paper.</p>}
                  {activeView === "guide" && stage === "READING" && <p className={styles.flowInstruction}>Read the section alongside the guide, then start the checkpoint to test your understanding.</p>}
                  {activeView === "questions" && stage === "CHECKPOINT" && <p className={styles.flowInstruction}>Answer each question in your own words and submit it for feedback. Drafts save automatically.</p>}
                  {activeView === "questions" && stage === "FEEDBACK" && <p className={styles.flowInstruction}>You have feedback for every question in this section.</p>}
                  {activeView === "questions" && stage === "REVIEW" && <p className={styles.flowInstruction}>Look back over your answers and feedback before moving on.</p>}
                  {activeView === "questions" && !hasQuestions && stage !== "NEXT_SECTION" && <p className={styles.flowInstruction}>Questions open after the guide and reading step. Switch to Guide to continue.</p>}
                  {activeView === "guide" && stage !== "PREVIEW" && !guide && !historyLoading && !historyError && (
                    <div className={styles.flowInstruction}>
                      <p>This section has no reading guide yet. A guide previews its objective, key ideas, and terms.</p>
                      <button type="button" className={styles.retryGrade} disabled={!selectedSection || busy} onClick={() => void handleGuideGeneration()}>{isGeneratingGuide ? "Preparing guide…" : "Prepare reading guide"}</button>
                    </div>
                  )}
                  <label className={styles.sectionSelectLabel} htmlFor={`${id}-question-section`}>Section</label>
                  <div className={styles.questionControls}>
                    <select
                      id={`${id}-question-section`}
                      className={styles.sectionSelect}
                      value={selectedSection?.id ?? ""}
                      disabled={busy || historyLoading}
                      onChange={(event) => selectSection(event.currentTarget.value)}
                    >
                      {sections.map((section) => <option key={section.id} value={section.id}>{section.title}</option>)}
                    </select>
                    {activeView === "guide" && stage === "PREVIEW" && <button
                      type="button"
                      className={styles.generateButton}
                      disabled={!selectedSection || busy || historyLoading}
                      onClick={() => void handleGuideGeneration()}
                    >
                      {isGeneratingGuide ? "Preparing guide…" : guide ? "Open saved guide" : "Prepare reading guide"}
                    </button>}
                    {activeView === "guide" && stage === "READING" && <button
                      type="button"
                      className={styles.generateButton}
                      disabled={!selectedSection || busy || historyLoading}
                      onClick={() => void handleQuestionGeneration()}
                    >
                      {isGenerating ? "Opening checkpoint…" : "Start comprehension checkpoint"}
                    </button>}
                  </div>
                  {isGeneratingGuide && <p role="status" className={`${styles.flowInstruction} ${styles.working}`}>Preparing a reading guide from this section…</p>}
                  {isGenerating && !generatingAfterImport && <p role="status" className={`${styles.flowInstruction} ${styles.working}`}>Generating questions grounded in this section…</p>}
                  {historyLoading && <p role="status" className={`${styles.flowInstruction} ${styles.working}`}>Loading saved guide and question versions…</p>}
                  {historyError && <p className={styles.error} role="alert">{historyError} Reopen this paper to retry loading saved versions.</p>}
                  {questionError && (
                    <div className={styles.guideError} role="alert">
                      <p>{questionError}</p>
                      <button type="button" className={styles.retryGrade} disabled={busy || historyLoading} onClick={() => void handleQuestionGeneration()}>Retry question request</button>
                    </div>
                  )}
                  {activeView === "guide" && guideError && (
                    <div className={styles.guideError} role="alert">
                      <p>{guideError}</p>
                      <button type="button" className={styles.retryGrade} disabled={isGeneratingGuide} onClick={() => void handleGuideGeneration()}>Retry guide</button>
                    </div>
                  )}
                  {activeView === "guide" && guide && stage !== "PREVIEW" && (
                    <section className={styles.sectionGuide} aria-label={`Reading guide for ${guide.sourceSection.title}`}>
                      <p className={styles.questionSetSource}>Before reading · {guide.sourceSection.title}</p>
                      <p className={styles.guideInstruction}>Use these prompts as you read the paper beside this guide. The guide is a companion to the paper.</p>
                      <h3>Objective</h3>
                      <GuideItem item={guide.objective} />
                      <h3>Prerequisite concepts</h3>
                      {guide.prerequisiteConcepts.length ? <ul>{guide.prerequisiteConcepts.map((item, index) => <li key={`prerequisite-${index}`}><GuideItem item={item} /></li>)}</ul> : <p className={styles.guideEmpty}>No prerequisite concepts were identified from this section.</p>}
                      <h3>Key ideas to watch for</h3>
                      <ul>{guide.keyIdeas.map((item, index) => <li key={`idea-${index}`}><GuideItem item={item} /></li>)}</ul>
                      <h3>Important terminology</h3>
                      {guide.terminology.length ? <ul>{guide.terminology.map((item, index) => <li key={`term-${index}`}><strong>{item.term}</strong> — {item.meaning}<details className={styles.guideEvidence}><summary>Source evidence</summary><blockquote>{item.sourceEvidence}</blockquote></details></li>)}</ul> : <p className={styles.guideEmpty}>No section-specific terminology was identified.</p>}
                      <h3>Reading prompts</h3>
                      <ol>{guide.readingPrompts.map((item, index) => <li key={`prompt-${index}`}><GuideItem item={item} /></li>)}</ol>
                    </section>
                  )}
                  {activeView === "questions" && hasQuestions && questionSet && (
                    <section className={styles.questionSet} aria-label="Generated comprehension questions">
                      <p className={styles.questionSetSource}>Questions from {questionSet.sourceSection.title}</p>
                      {(() => {
                        const question = questionSet.questions[questionIndex];
                        const answer = answers[question.id] ?? EMPTY_ANSWER;
                        const isSaved = answer.submitted !== null && answer.submitted === answer.draft;
                        const isCurrentGrade = answer.grade !== null && answer.gradedAnswer === answer.draft;

                        return (
                          <article className={styles.generatedQuestion} aria-live="polite" aria-atomic="true">
                            <div className={styles.questionMeta}>
                              <span>Question {questionIndex + 1} of {questionSet.questions.length}</span>
                              <span>{question.type}</span>
                              <span>{question.difficulty}</span>
                            </div>
                            <p className={styles.questionText}>{question.question}</p>
                            {question.hint && <details className={styles.questionHint}><summary>Show hint</summary><p>{question.hint}</p></details>}
                            <form
                              className={styles.answerForm}
                              onSubmit={(event) => {
                                event.preventDefault();
                                void gradeAnswer(question, answer.draft);
                              }}
                            >
                              <label htmlFor={`${id}-answer-${question.id}`}>Your response</label>
                              <textarea
                                id={`${id}-answer-${question.id}`}
                                value={answer.draft}
                                required
                                maxLength={20_000}
                                onChange={(event) => {
                                  const draft = event.currentTarget.value;
                                  transition({ type: "ANSWER_EDITED" });
                                  updateAnswer(question.id, { draft, grade: answer.gradedAnswer === draft ? answer.grade : null, gradingError: null });
                                }}
                                rows={5}
                                placeholder="Write your response in your own words…"
                              />
                              <div className={styles.answerActions}>
                                <button type="submit" className={styles.submitAnswer} disabled={answer.isGrading || isCurrentGrade}>{answer.isGrading ? "Grading answer…" : isCurrentGrade ? "Feedback saved for this answer" : answer.submitted === null ? "Submit and grade" : "Grade revised answer"}</button>
                                <span role="status" aria-live="polite" className={answer.isGrading ? styles.working : undefined}>
                                  {answer.isGrading ? "Checking your answer against the rubric and paper section…" : isCurrentGrade ? answer.persistence === "saving" ? "Feedback is ready; saving this attempt…" : answer.persistence === "saved" ? "Feedback and attempt saved." : answer.persistence === "failed" ? "Feedback is ready, but this attempt was not saved." : "Feedback is ready." : isSaved ? "Response submitted for this question." : answer.submitted !== null ? "You have changes that are not submitted yet." : ""}
                                </span>
                              </div>
                              {answer.gradingError && (
                                <div className={styles.gradingError} role="alert">
                                  <p>{answer.gradingError}</p>
                                  <button type="button" className={styles.retryGrade} disabled={answer.isGrading || answer.submitted === null} onClick={() => void gradeAnswer(question, answer.submitted ?? answer.draft)}>Retry grading</button>
                                </div>
                              )}
                              {isCurrentGrade && answer.grade && (
                                <section className={styles.gradingFeedback} aria-label="Answer feedback">
                                  <h3>Feedback · {answer.grade.score} / {answer.grade.maxScore}</h3>
                                  <p>{answer.grade.feedback}</p>
                                  <div className={styles.feedbackColumns}>
                                    <div><h4>Correct concepts</h4>{answer.grade.correctConcepts.length ? <ul>{answer.grade.correctConcepts.map((concept, index) => <li key={`correct-${index}`}>{concept}</li>)}</ul> : <p>None identified yet.</p>}</div>
                                    <div><h4>Missing concepts</h4>{answer.grade.missingConcepts.length ? <ul>{answer.grade.missingConcepts.map((concept, index) => <li key={`missing-${index}`}>{concept}</li>)}</ul> : <p>None identified.</p>}</div>
                                    <div><h4>Misconceptions</h4>{answer.grade.misconceptions.length ? <ul>{answer.grade.misconceptions.map((concept, index) => <li key={`misconception-${index}`}>{concept}</li>)}</ul> : <p>None identified.</p>}</div>
                                  </div>
                                </section>
                              )}
                              {isCurrentGrade && answer.persistenceError && answer.grade && (
                                <div className={styles.gradingError} role="alert">
                                  <p>{answer.persistenceError}</p>
                                  <button type="button" className={styles.retryGrade} disabled={answer.persistence === "saving"} onClick={() => {
                                    const grade = answer.grade;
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
                        );
                      })()}
                    </section>
                  )}
                  {activeView === "questions" && stage === "CHECKPOINT" && questionSet && questionSet.questions.every((question) => {
                    const answer = answers[question.id];
                    return answer?.grade !== null && answer?.grade !== undefined && answer.gradedAnswer === answer.draft;
                  }) && (
                    <button type="button" className={styles.generateButton} onClick={() => transition({ type: "CHECKPOINT_COMPLETE" })}>View section feedback</button>
                  )}
                  {activeView === "questions" && stage === "FEEDBACK" && <button type="button" className={styles.generateButton} onClick={() => transition({ type: "REVIEW_FEEDBACK" })}>Review section</button>}
                  {activeView === "questions" && stage === "REVIEW" && <button type="button" className={styles.generateButton} onClick={() => {
                    if (hasNextSection) selectSection(sections[sectionIndex + 1].id);
                    else transition({ type: "ADVANCE_SECTION", hasNextSection: false });
                  }}>{hasNextSection ? "Continue to next section" : "Finish paper"}</button>}
                  {stage === "NEXT_SECTION" && (
                    <section className={styles.completion} aria-labelledby={`${id}-complete-heading`}>
                      <p className={styles.eyebrow}>Paper complete</p>
                      <h3 id={`${id}-complete-heading`}>You worked through every section of this paper.</h3>
                      <p>{paperResults?.questionsAnswered ? `${paperResults.questionsAnswered} saved answer${paperResults.questionsAnswered === 1 ? "" : "s"} · average score ${paperResults.averageScorePercent}%.` : "Your answers and feedback are saved with this paper."}</p>
                      {paperResults && paperResults.conceptsNeedingReview.length > 0 && <p><strong>Worth revisiting:</strong> {paperResults.conceptsNeedingReview.join(", ")}</p>}
                      <div className={styles.completionActions}>
                        <a className={styles.generateButton} href="#paper-results">See your learning results</a>
                        <button type="button" className={styles.retryGrade} onClick={startAnotherPaper}>Start another paper</button>
                      </div>
                    </section>
                  )}
                  {activeView === "questions" && questionSet?.researchQuestions && <section className={styles.researchQuestions} aria-label="Proposed research questions">
                    <h3>Proposed research questions</h3>
                    <p>Based on {questionSet.sourceSection.title}{paper?.metadata?.fullTextAvailable === false ? " · Abstract-only analysis" : ""}. These are proposals for investigation.</p>
                    {questionSet.researchQuestions.length === 0 && <p>No explicit research gap was supported by this section. Try the discussion, limitations, or conclusion section.</p>}
                    {questionSet.researchQuestions.map((question) => <article key={question.question}>
                      <h4>{question.question}</h4><p>{question.rationale}</p><p><strong>Research gap:</strong> {question.researchGap}</p>
                      <blockquote>{question.sourceEvidence}</blockquote><p>Source: {question.sourceSection.title}</p>
                    </article>)}
                  </section>}
                  {activeView === "guide" && <details className={styles.textFallback}>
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
                  <details className={styles.advanced}>
                    <summary>Saved versions and regeneration</summary>
                    <div className={styles.versionActions}>
                      {artifacts.some((item) => item.kind === "guide") && <label>Guide version<select aria-label="Saved guide version" value={sectionProgress.guideId ?? ""} disabled={busy || historyLoading} onChange={(event) => { const guideId = event.currentTarget.value; updateSection(selectedSectionId, (current) => ({ ...current, guideId: guideId || null, activeView: "guide", stage: current.stage === "PREVIEW" ? "READING" : current.stage })); }}><option value="" disabled>Choose a saved guide</option>{artifacts.filter((item) => item.kind === "guide").sort((a,b) => b.version - a.version).map((item) => <option key={item.id} value={item.id}>Version {item.version} · {new Date(item.createdAt).toLocaleString()}</option>)}</select></label>}
                      {artifacts.some((item) => item.kind === "questions") && <label>Question version<select aria-label="Saved question version" value={sectionProgress.questionSetId ?? ""} disabled={busy || historyLoading} onChange={(event) => { const questionSetId = event.currentTarget.value; updateSection(selectedSectionId, (current) => ({ ...current, questionSetId: questionSetId || null, activeView: "questions", questionIndex: 0, stage: "CHECKPOINT" })); }}><option value="" disabled>Choose saved questions</option>{artifacts.filter((item) => item.kind === "questions").sort((a,b) => b.version - a.version).map((item) => <option key={item.id} value={item.id}>Version {item.version} · {new Date(item.createdAt).toLocaleString()}</option>)}</select></label>}
                      {olderGuides && <button type="button" className={styles.retryGrade} disabled={busy} onClick={() => void loadOlderVersions("guide")}>Load older guide versions</button>}
                      {olderQuestions && <button type="button" className={styles.retryGrade} disabled={busy} onClick={() => void loadOlderVersions("questions")}>Load older question versions</button>}
                      <button type="button" className={styles.retryGrade} disabled={busy || historyLoading} onClick={() => void generate("guide", true)}>Generate a new guide version</button>
                      {(guide || questionSet || paper?.metadata?.arxivId) && <button type="button" className={styles.retryGrade} disabled={busy || historyLoading} onClick={() => void generate("questions", true)}>Generate a new question version</button>}
                    </div>
                    <p className={styles.description}>Regenerating uses AI allowance. Earlier versions and your answers stay saved.</p>
                  </details>
                </div>
              )}
            </>
          ) : (
            <p className={styles.extractionError} role="alert">
              {extraction.error.message}
            </p>
          )}
        </section>
      )}
      {!extraction && <section className={styles.emptyLearning} aria-label="Learning workspace"><p className={styles.eyebrow}>Guide and questions</p><h2>{selectedFile ? "Extract the paper to continue" : "How it works"}</h2>{selectedFile ? <p>Extract its text to see sections and prepare a reading guide.</p> : <ol className={styles.howItWorks}><li><strong>Add a paper.</strong> Paste an arXiv link or ID above.</li><li><strong>Get your bearings.</strong> A short guide previews each section’s key ideas and terms.</li><li><strong>Check your understanding.</strong> Answer questions drawn from the paper and get feedback on each answer.</li></ol>}</section>}
      </div>
      <section id="paper-results" tabIndex={-1} className={styles.savedAttempts} aria-labelledby="paper-results-heading">
        <h2 id="paper-results-heading">Paper learning results</h2>
        <p className={styles.resultsIntro}>Saved attempts belong to your account and appear when you sign in on another device. <Link href="/data-handling">Data and retention notice</Link></p>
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
        {claimFeedback && <p role="status">{claimFeedback}</p>}
        {!selectedPaperId ? <p className={styles.libraryEmpty}>Open a paper to see its scores, concepts, and saved answers here.</p> : attemptsLoading ? <p role="status" className={styles.working}>Loading saved results…</p> : attemptsError ? <div role="alert" className={styles.gradingError}><p>{attemptsError}</p><button type="button" className={styles.retryGrade} onClick={() => void refreshAttempts()}>Retry loading</button></div> : paperResults && paperResults.questionsAnswered === 0 ? <p className={styles.libraryEmpty}>No saved attempts for this paper yet. Answers you submit for feedback are saved here.</p> : paperResults && (
          <>
            <dl className={styles.resultsSummary}>
              <div><dt>Saved questions answered</dt><dd>{paperResults.questionsAnswered}</dd></div>
              <div><dt>Average saved score</dt><dd>{paperResults.averageScorePercent}%</dd></div>
              <div><dt>Concepts answered well</dt><dd>{paperResults.conceptsAnsweredWell.length ? paperResults.conceptsAnsweredWell.join(", ") : "None identified yet."}</dd></div>
              <div><dt>Concepts needing review</dt><dd>{paperResults.conceptsNeedingReview.length ? paperResults.conceptsNeedingReview.join(", ") : "None identified."}</dd></div>
            </dl>
            <h3>Attempts for this paper</h3>
            {savedAttempts.filter((attempt) => attempt.paper.id === selectedPaperId).map((attempt) => (
              <article key={attempt.id} className={styles.savedAttempt}>
                <p className={styles.questionSetSource}>{attempt.section.title} · Section {attempt.section.order}</p>
                <p><strong>Question:</strong> {attempt.question}</p>
                <p><strong>Your answer:</strong> {attempt.answer}</p>
                <p><strong>Score:</strong> {attempt.grade.score} / {attempt.grade.maxScore} · {new Date(attempt.createdAt).toLocaleString()}</p>
                <button type="button" className={styles.deleteButton} disabled={deletingAllAttempts || deletingAttemptId !== null} onClick={() => void deleteSavedAttempts(attempt.id)}>
                  {deletingAttemptId === attempt.id ? "Deleting…" : "Delete this attempt"}
                </button>
              </article>
            ))}
          </>
        )}
        {savedAttempts.length > 0 && !attemptsLoading && !attemptsError && (
          <div className={styles.dangerZone}>
            <p>Remove every saved attempt in your account, including attempts for other papers.</p>
            <button type="button" className={styles.deleteButton} disabled={deletingAllAttempts || deletingAttemptId !== null} onClick={() => void deleteSavedAttempts()}>
              {deletingAllAttempts ? "Deleting all attempts…" : "Delete all saved attempts in my account"}
            </button>
          </div>
        )}
      </section>
    </div>
  );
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
function StageSteps({ stage, sectionNumber, sectionCount }: { stage: LearningStage; sectionNumber: number; sectionCount: number }) {
  const currentStep = stage === "NEXT_SECTION" ? STAGE_STEPS.length : STAGE_STEPS.findIndex(({ stages }) => stages.includes(stage));
  return (
    <div className={styles.stageProgress}>
      <p className={styles.flowProgress}>Section {sectionNumber} of {sectionCount} · {STAGE_LABELS[stage]}</p>
      <ol className={styles.stageSteps} aria-label="Steps for this section">
        {STAGE_STEPS.map(({ label }, index) => (
          <li key={label} data-state={index < currentStep ? "past" : index === currentStep ? "current" : "upcoming"} aria-current={index === currentStep ? "step" : undefined}>{label}</li>
        ))}
      </ol>
    </div>
  );
}

function researchSection(paper: PaperWorkspace) {
  const eligible = paper.sections.filter((section) => section.content.trim().length > 0 && section.content.length <= 100_000);
  return eligible.find((section) => /limitation|discussion|conclusion|future/i.test(section.title))
    ?? eligible.find((section) => /introduction/i.test(section.title))
    ?? eligible.find((section) => !/front matter|reference|bibliography/i.test(section.title));
}

function GuideItem({ item }: { item: { text: string; sourceEvidence: string } }) {
  return <>{item.text}<details className={styles.guideEvidence}><summary>Source evidence</summary><blockquote>{item.sourceEvidence}</blockquote></details></>;
}

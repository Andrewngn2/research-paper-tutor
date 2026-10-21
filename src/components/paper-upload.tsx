"use client";

import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import { formatFileSize, validatePaperFile } from "../lib/paper-file";
import { extractPaper, type PaperExtractionResult } from "../lib/pdf-extraction";
import { splitIntoSections } from "../lib/paper-sections";
import { AnswerGradeSchema, type AnswerGrade } from "../lib/grading";
import type { Question } from "../lib/questions";
import { QuestionSetSchema, type QuestionSet } from "../lib/questions";
import { SectionGuideSchema, type SectionGuide } from "../lib/guides";
import { transitionLearningStage, type LearningStage } from "../lib/learning-flow";
import { SavedAttemptSchema, type SavedAttempt } from "../lib/attempts";
import { summarizePaperAttempts } from "../lib/paper-results";
import PdfViewer from "./pdf-viewer";
import styles from "./paper-upload.module.css";

type LocalAnswer = {
  draft: string;
  submitted: string | null;
  grade: AnswerGrade | null;
  gradedAnswer: string | null;
  gradingError: string | null;
  isGrading: boolean;
  persistence: "idle" | "saving" | "saved" | "failed";
  persistenceError: string | null;
};

const EMPTY_ANSWER: LocalAnswer = { draft: "", submitted: null, grade: null, gradedAnswer: null, gradingError: null, isGrading: false, persistence: "idle", persistenceError: null };

function requireSignedInResponse(response: Response): void {
  if (response.status === 401) {
    window.location.replace("/login?next=%2Fdashboard");
    throw new Error("Log in to continue.");
  }
}

export default function PaperUpload() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [extraction, setExtraction] = useState<PaperExtractionResult | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [selectedSectionId, setSelectedSectionId] = useState("");
  const [questionSet, setQuestionSet] = useState<QuestionSet | null>(null);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, LocalAnswer>>({});
  const [isGenerating, setIsGenerating] = useState(false);
  const [guide, setGuide] = useState<SectionGuide | null>(null);
  const [guideError, setGuideError] = useState<string | null>(null);
  const [isGeneratingGuide, setIsGeneratingGuide] = useState(false);
  const [stage, setStage] = useState<LearningStage>("PREVIEW");
  const [savedAttempts, setSavedAttempts] = useState<SavedAttempt[]>([]);
  const [selectedPaperId, setSelectedPaperId] = useState<string | null>(null);
  const [attemptsError, setAttemptsError] = useState<string | null>(null);
  const [attemptsLoading, setAttemptsLoading] = useState(true);
  const [legacyCount, setLegacyCount] = useState(0);
  const [isClaimingLegacy, setIsClaimingLegacy] = useState(false);
  const [claimFeedback, setClaimFeedback] = useState<string | null>(null);
  const [deletingAttemptId, setDeletingAttemptId] = useState<string | null>(null);
  const [deletingAllAttempts, setDeletingAllAttempts] = useState(false);
  const [deleteFeedback, setDeleteFeedback] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<"guide" | "questions">("guide");
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const extractionRequest = useRef(0);
  const questionGenerationRequest = useRef(0);
  const guideGenerationRequest = useRef(0);
  const gradingSession = useRef(0);
  const id = useId();
  const fileInputId = `${id}-paper`;
  const descriptionId = `${id}-description`;
  const selectionId = `${id}-selection`;
  const errorId = `${id}-error`;
  const controlLabel = selectedFile ? "Replace paper" : "Choose a paper";
  const describedBy = `${descriptionId} ${selectionId}${error ? ` ${errorId}` : ""}`;
  const sections = extraction?.status === "success" ? splitIntoSections(extraction.text) : [];
  const selectedSection = sections.find(({ id }) => id === selectedSectionId) ?? sections[0];
  const sectionIndex = selectedSection ? sections.findIndex(({ id }) => id === selectedSection.id) : -1;
  const hasNextSection = sectionIndex >= 0 && sectionIndex < sections.length - 1;
  const paperResults = selectedPaperId ? summarizePaperAttempts(savedAttempts, selectedPaperId) : null;
  const hasQuestions = questionSet !== null && ["CHECKPOINT", "FEEDBACK", "REVIEW"].includes(stage);
  const currentQuestion = hasQuestions ? questionSet.questions[questionIndex] : null;

  useEffect(() => {
    if (!selectedFile) return;
    const url = URL.createObjectURL(selectedFile);
    setPdfUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [selectedFile]);

  async function getPaperId(text: string): Promise<string> {
    const paperDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(paperDigest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  async function refreshAttempts() {
    setAttemptsLoading(true);
    try {
      const response = await fetch("/api/attempts", { cache: "no-store" });
      requireSignedInResponse(response);
      const result: unknown = await response.json();
      if (!response.ok || typeof result !== "object" || result === null || !("attempts" in result) || !Array.isArray(result.attempts)
        || !("legacyCount" in result) || typeof result.legacyCount !== "number" || !Number.isSafeInteger(result.legacyCount) || result.legacyCount < 0) {
        throw new Error(typeof result === "object" && result !== null && "error" in result && typeof result.error === "string" ? result.error : "Saved attempts could not be loaded.");
      }
      const parsedAttempts = SavedAttemptSchema.array().safeParse(result.attempts);
      if (!parsedAttempts.success) throw new Error("Saved attempts could not be validated. Try loading them again.");
      setSavedAttempts(parsedAttempts.data);
      setLegacyCount(result.legacyCount);
      setAttemptsError(null);
    } catch (loadError: unknown) {
      setAttemptsError(loadError instanceof Error ? loadError.message : "Saved attempts could not be loaded.");
    } finally {
      setAttemptsLoading(false);
    }
  }

  useEffect(() => { void refreshAttempts(); }, []);

  async function claimLegacyAttempts() {
    setIsClaimingLegacy(true);
    setClaimFeedback(null);
    try {
      const response = await fetch("/api/attempts/claim", { method: "POST" });
      requireSignedInResponse(response);
      const result: unknown = await response.json();
      if (!response.ok || typeof result !== "object" || result === null || !("claimedCount" in result)
        || typeof result.claimedCount !== "number" || !Number.isSafeInteger(result.claimedCount) || result.claimedCount < 0) {
        throw new Error(typeof result === "object" && result !== null && "error" in result && typeof result.error === "string" ? result.error : "Older attempts could not be claimed.");
      }
      setClaimFeedback(result.claimedCount > 0
        ? `${result.claimedCount} older attempt${result.claimedCount === 1 ? "" : "s"} moved to this account.`
        : "No unclaimed attempts remain in this browser profile.");
      await refreshAttempts();
    } catch (claimError: unknown) {
      setClaimFeedback(claimError instanceof Error ? claimError.message : "Older attempts could not be claimed.");
    } finally {
      setIsClaimingLegacy(false);
    }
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
    if (!selectedSection || !extraction || extraction.status !== "success") return;
    setAnswers((current) => ({ ...current, [question.id]: { ...(current[question.id] ?? EMPTY_ANSWER), persistence: "saving", persistenceError: null } }));
    try {
      const paperId = await getPaperId(extraction.text);
      const response = await fetch("/api/attempts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paper: { id: paperId, filename: extraction.filename },
          section: { id: selectedSection.id, title: selectedSection.title, order: selectedSection.order },
          question: question.question,
          answer: answerText,
          grade,
        }),
      });
      requireSignedInResponse(response);
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(typeof result === "object" && result !== null && "error" in result && typeof result.error === "string" ? result.error : "Your answer was graded, but the attempt was not saved.");
      setAnswers((current) => ({ ...current, [question.id]: { ...(current[question.id] ?? EMPTY_ANSWER), persistence: "saved", persistenceError: null } }));
      await refreshAttempts();
    } catch (saveError: unknown) {
      setAnswers((current) => ({ ...current, [question.id]: { ...(current[question.id] ?? EMPTY_ANSWER), persistence: "failed", persistenceError: saveError instanceof Error ? saveError.message : "Your answer was graded, but the attempt was not saved." } }));
    }
  }

  function transition(action: Parameters<typeof transitionLearningStage>[1]) {
    setStage((current) => transitionLearningStage(current, action));
  }

  async function gradeAnswer(question: Question, answerText: string) {
    if (!selectedSection) return;
    const session = gradingSession.current;
    setAnswers((current) => ({
      ...current,
      [question.id]: { ...(current[question.id] ?? EMPTY_ANSWER), draft: answerText, submitted: answerText, grade: null, gradedAnswer: null, gradingError: null, isGrading: true },
    }));
    try {
      const response = await fetch("/api/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: question.question,
          gradingRubric: question.gradingRubric,
          sourceSection: selectedSection,
          answer: answerText,
        }),
      });
      requireSignedInResponse(response);
      const result: unknown = await response.json();
      if (session !== gradingSession.current) return;
      if (!response.ok) {
        const message = typeof result === "object" && result !== null && "error" in result && typeof result.error === "string"
          ? result.error
          : "Grading could not be completed. Try again.";
        throw new Error(message);
      }
      const parsed = AnswerGradeSchema.safeParse(result);
      if (!parsed.success || parsed.data.maxScore !== question.gradingRubric.length) {
        throw new Error("The grading result could not be read. The attempt was not saved; try grading it again.");
      }
      setAnswers((current) => ({
        ...current,
        [question.id]: { ...(current[question.id] ?? EMPTY_ANSWER), grade: parsed.data, gradedAnswer: answerText, gradingError: null, isGrading: false },
      }));
      await saveCompletedAttempt(question, answerText, parsed.data);
      const allOtherAnswersGraded = questionSet?.questions
        .filter(({ id }) => id !== question.id)
        .every(({ id }) => {
          const otherAnswer = answers[id];
          return otherAnswer?.grade !== null && otherAnswer?.grade !== undefined && otherAnswer.gradedAnswer === otherAnswer.draft;
        }) ?? false;
      if (allOtherAnswersGraded && answerText === (answers[question.id]?.draft ?? answerText)) {
        transition({ type: "CHECKPOINT_COMPLETE" });
      }
    } catch (gradingError: unknown) {
      if (session !== gradingSession.current) return;
      transition({ type: "AI_REQUEST_FAILED" });
      setAnswers((current) => ({
        ...current,
        [question.id]: {
          ...(current[question.id] ?? EMPTY_ANSWER),
          gradingError: gradingError instanceof Error ? gradingError.message : "Grading could not be completed. Try again.",
          isGrading: false,
        },
      }));
    }
  }

  function handleSelection(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    // Keep the File in React state; clearing the input permits selecting it again.
    event.currentTarget.value = "";
    if (!file) return;

    const validationError = validatePaperFile(file);
    if (validationError) {
      setError(
        selectedFile
          ? `${validationError} Your previously selected paper is still selected.`
          : validationError,
      );
      return;
    }

    setSelectedFile(file);
    setPdfUrl(null);
    setActiveView("guide");
    setError(null);
    setExtraction(null);
    setSelectedPaperId(null);
    setQuestionSet(null);
    setGuide(null);
    setGuideError(null);
    transition({ type: "RESET" });
    guideGenerationRequest.current += 1;
    setIsGeneratingGuide(false);
    setQuestionIndex(0);
    setAnswers({});
    gradingSession.current += 1;
    questionGenerationRequest.current += 1;
    setIsGenerating(false);
    setIsExtracting(false);
    extractionRequest.current += 1;
  }

  async function handleExtraction() {
    if (!selectedFile || isExtracting || isGenerating) return;
    const request = ++extractionRequest.current;
    setIsExtracting(true);
    setError(null);

    try {
      const result = await extractPaper(selectedFile);
      const paperId = result.status === "success" ? await getPaperId(result.text) : null;
      if (request === extractionRequest.current) {
        setExtraction(result);
        setSelectedPaperId(paperId);
        setQuestionSet(null);
        setGuide(null);
        setGuideError(null);
        guideGenerationRequest.current += 1;
        setQuestionIndex(0);
        setAnswers({});
        gradingSession.current += 1;
        setSelectedSectionId("");
        setActiveView("guide");
        transition({ type: "RESET" });
      }
    } finally {
      if (request === extractionRequest.current) setIsExtracting(false);
    }
  }

  async function handleGuideGeneration() {
    if (!selectedSection || isGeneratingGuide) return;
    const request = ++guideGenerationRequest.current;
    setIsGeneratingGuide(true);
    setGuideError(null);
    try {
      const response = await fetch("/api/guides", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(selectedSection),
      });
      requireSignedInResponse(response);
      const result: unknown = await response.json();
      if (request !== guideGenerationRequest.current) return;
      if (!response.ok) {
        const message = typeof result === "object" && result !== null && "error" in result && typeof result.error === "string"
          ? result.error
          : "The section guide could not be generated. Try again.";
        throw new Error(message);
      }
      const parsed = SectionGuideSchema.safeParse(result);
      if (!parsed.success) throw new Error("The returned guide could not be validated. Try generating it again.");
      setGuide(parsed.data);
      setActiveView("guide");
      transition({ type: "GUIDE_READY" });
    } catch (generationError: unknown) {
      if (request === guideGenerationRequest.current) {
        transition({ type: "AI_REQUEST_FAILED" });
        setGuide(null);
        setGuideError(generationError instanceof Error ? generationError.message : "The section guide could not be generated. Try again.");
      }
    } finally {
      if (request === guideGenerationRequest.current) setIsGeneratingGuide(false);
    }
  }

  async function handleQuestionGeneration() {
    if (!selectedSection || isGenerating) return;
    const request = ++questionGenerationRequest.current;
    setIsGenerating(true);
    setError(null);

    try {
      const response = await fetch("/api/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: selectedSection.id,
          title: selectedSection.title,
          order: selectedSection.order,
          content: selectedSection.content,
        }),
      });
      requireSignedInResponse(response);
      const result: unknown = await response.json();
      if (request !== questionGenerationRequest.current) return;
      if (!response.ok) {
        const message = typeof result === "object" && result !== null && "error" in result && typeof result.error === "string"
          ? result.error
          : "Questions could not be generated. Try again.";
        throw new Error(message);
      }

      const parsed = QuestionSetSchema.safeParse(result);
      if (!parsed.success) throw new Error("The returned questions could not be read. Try generating them again.");
      if (request === questionGenerationRequest.current) {
        setQuestionSet(parsed.data);
        setActiveView("questions");
        setQuestionIndex(0);
        setAnswers({});
        gradingSession.current += 1;
        transition({ type: "QUESTIONS_READY" });
      }
    } catch (generationError: unknown) {
      if (request === questionGenerationRequest.current) {
        transition({ type: "AI_REQUEST_FAILED" });
        setError(generationError instanceof Error ? generationError.message : "Questions could not be generated. Try again.");
      }
    } finally {
      if (request === questionGenerationRequest.current) setIsGenerating(false);
    }
  }

  return (
    <div className={styles.upload}>
      <div className={styles.workspaceHeading}>
        <div>
          <p className={styles.eyebrow}>Current paper</p>
          <h2>{selectedFile?.name ?? "Choose a paper to begin"}</h2>
          <p>{selectedSection && extraction?.status === "success" ? `${selectedSection.title} · Section ${sectionIndex + 1} of ${sections.length} · ${stage.replaceAll("_", " ").toLowerCase()}` : "Your paper and unfinished work stay in this browser tab."}</p>
        </div>
      </div>
      <div className={styles.selectionRow}>
        <svg className={styles.paperIcon} viewBox="0 0 32 40" aria-hidden="true">
          <path d="M6 2h13l7 7v29H6zM19 2v7h7M11 17h10M11 23h10M11 29h7" />
        </svg>
        <div className={styles.selection}>
          <div id={selectionId} role="status" aria-live="polite" aria-atomic="true">
            {selectedFile ? (
              <>
                <p className={styles.filename}>{selectedFile.name}</p>
                <p className={styles.metadata}>
                  {formatFileSize(selectedFile.size)} · Selected in this browser
                </p>
              </>
            ) : (
              <>
                <p className={styles.filename}>Make room for your next paper.</p>
                <p className={styles.metadata}>Select one PDF research paper.</p>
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
            onChange={handleSelection}
            tabIndex={0}
          />
          <label
            htmlFor={fileInputId}
            className={styles.chooseButton}
            aria-describedby={describedBy}
          >
            {controlLabel}
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 12h15M13 5l7 7-7 7" />
            </svg>
          </label>
        </div>
      </div>
      <p id={descriptionId} className={styles.description}>
        Your PDF stays in this browser. Leaving or reloading clears the paper and unfinished work; saved answers return after you reselect and extract the same paper.
      </p>
      <p className={styles.dataDisclosure}>
        Use only public, published papers. Before Gemini creates a guide or questions, the selected section text is sent to Google; grading also sends your answer. Saved attempts are kept in Supabase for up to 90 days plus daily cleanup. <Link href="/data-handling" target="_blank" rel="noopener noreferrer">Read how your data is handled</Link>.
      </p>
      {error && <p id={errorId} className={styles.error} role="alert">{error}</p>}
      {selectedFile && (
        <button
          type="button"
          className={styles.extractButton}
          disabled={isExtracting || isGenerating || isGeneratingGuide}
          onClick={handleExtraction}
        >
          {isExtracting ? "Extracting text…" : extraction ? "Extract text again" : "Extract text"}
        </button>
      )}
      <div className={styles.progressStrip} aria-label="Paper and session progress">
        <div><span>Reading</span><strong>{selectedSection ? `${selectedSection.title} · ${sectionIndex + 1}/${sections.length}` : "No section selected"}</strong></div>
        <div><span>Stage in this tab</span><strong>{selectedSection ? stage.replaceAll("_", " ").toLowerCase() : "Choose a paper"}</strong></div>
        <div><span>Question in this tab</span><strong>{currentQuestion && questionSet ? `${questionIndex + 1} of ${questionSet.questions.length}` : "Not started"}</strong></div>
        <div><span>Saved answers for this paper</span><strong>{!selectedPaperId ? "Select and extract" : attemptsLoading ? "Loading…" : attemptsError ? "Unavailable" : paperResults?.questionsAnswered ?? 0}</strong></div>
        <div><span>Average saved score</span><strong>{!selectedPaperId ? "—" : attemptsLoading ? "Loading…" : attemptsError ? "Unavailable" : paperResults?.questionsAnswered ? `${paperResults.averageScorePercent}%` : "—"}</strong></div>
      </div>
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
          {pdfUrl && selectedFile ? <PdfViewer key={pdfUrl} file={selectedFile} /> : <p className={styles.emptyViewer}>Choose a PDF to read its original pages, figures, and tables here.</p>}
          <p className={styles.viewerNote}>The PDF stays in this browser. Detected text sections are not linked to PDF page numbers.</p>
        </section>
      {extraction && (
        <section className={styles.extraction} aria-label="PDF text extraction result">
          {extraction.status === "success" ? (
            <>
              <p className={styles.extractionStatus} role="status">
                Text extracted from {extraction.filename}.
              </p>
              <div className={styles.viewButtons} role="group" aria-label="Learning views">
                <button type="button" aria-pressed={activeView === "guide"} onClick={() => setActiveView("guide")}>Guide</button>
                <button type="button" aria-pressed={activeView === "questions"} onClick={() => setActiveView("questions")}>Questions</button>
              </div>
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
              {sections.length > 0 && (
                <div className={styles.questionGenerator}>
                  <p className={styles.flowProgress} role="status">Section {Math.max(sectionIndex + 1, 1)} of {sections.length} · {stage.replaceAll("_", " ")}</p>
                  {activeView === "guide" && stage === "PREVIEW" && <p className={styles.flowInstruction}>Preview this section with a source-grounded guide before reading the original paper.</p>}
                  {activeView === "guide" && stage === "READING" && <p className={styles.flowInstruction}>Read the original PDF alongside the guide, then start the checkpoint.</p>}
                  {activeView === "questions" && stage === "CHECKPOINT" && <p className={styles.flowInstruction}>Answer each question and submit it for feedback. Your draft stays in this tab.</p>}
                  {activeView === "questions" && stage === "FEEDBACK" && <p className={styles.flowInstruction}>You have received feedback for every question in this section.</p>}
                  {activeView === "questions" && stage === "REVIEW" && <p className={styles.flowInstruction}>Review your answers and feedback before moving on.</p>}
                  {stage === "NEXT_SECTION" && <p className={styles.flowInstruction}>You finished the final section. This paper has no more sections to review.</p>}
                  {activeView === "questions" && !hasQuestions && stage !== "NEXT_SECTION" && <p className={styles.flowInstruction}>Questions open after the guide and reading step. Use the Guide view to continue.</p>}
                  {activeView === "guide" && stage === "PREVIEW" && <label className={styles.sectionSelectLabel} htmlFor={`${id}-question-section`}>Selected paper section</label>}
                  <div className={styles.questionControls}>
                    {activeView === "guide" && stage === "PREVIEW" && <select
                      id={`${id}-question-section`}
                      className={styles.sectionSelect}
                      value={selectedSection?.id ?? ""}
                      disabled={isGenerating || isGeneratingGuide}
                      onChange={(event) => {
                        questionGenerationRequest.current += 1;
                        guideGenerationRequest.current += 1;
                        setSelectedSectionId(event.currentTarget.value);
                        setActiveView("guide");
                        setQuestionSet(null);
                        setGuide(null);
                        setGuideError(null);
                        transition({ type: "RESET" });
                        setQuestionIndex(0);
                        setAnswers({});
                        gradingSession.current += 1;
                        setError(null);
                        setIsGenerating(false);
                      }}
                    >
                      {sections.map((section) => <option key={section.id} value={section.id}>{section.title}</option>)}
                    </select>}
                    {activeView === "guide" && stage === "PREVIEW" && <button
                      type="button"
                      className={styles.generateButton}
                      disabled={!selectedSection || isGeneratingGuide}
                      onClick={handleGuideGeneration}
                    >
                      {isGeneratingGuide ? "Preparing guide…" : guide ? "Regenerate guide" : "Prepare reading guide"}
                    </button>}
                    {activeView === "guide" && stage === "READING" && <button
                      type="button"
                      className={styles.generateButton}
                      disabled={!selectedSection || isGenerating || isGeneratingGuide}
                      onClick={() => void handleQuestionGeneration()}
                    >
                      {isGenerating ? "Generating questions…" : "Start comprehension checkpoint"}
                    </button>}
                  </div>
                  {activeView === "guide" && guideError && (
                    <div className={styles.guideError} role="alert">
                      <p>{guideError}</p>
                      <button type="button" className={styles.retryGrade} disabled={isGeneratingGuide} onClick={() => void handleGuideGeneration()}>Retry guide</button>
                    </div>
                  )}
                  {activeView === "guide" && guide && stage !== "PREVIEW" && (
                    <section className={styles.sectionGuide} aria-label={`Reading guide for ${guide.sourceSection.title}`}>
                      <p className={styles.questionSetSource}>Before reading · {guide.sourceSection.title}</p>
                      <p className={styles.guideInstruction}>Use these prompts as you read the original PDF beside this guide. The guide is a companion to the paper.</p>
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
                                onChange={(event) => {
                                  const draft = event.currentTarget.value;
                                  transition({ type: "ANSWER_EDITED" });
                                  setAnswers((current) => ({
                                    ...current,
                                    [question.id]: {
                                      ...(current[question.id] ?? EMPTY_ANSWER),
                                      draft,
                                      grade: (current[question.id] ?? EMPTY_ANSWER).gradedAnswer === draft ? (current[question.id] ?? EMPTY_ANSWER).grade : null,
                                      gradingError: null,
                                    },
                                  }));
                                }}
                                rows={5}
                                placeholder="Write your response in your own words…"
                              />
                              <div className={styles.answerActions}>
                                <button type="submit" className={styles.submitAnswer} disabled={answer.isGrading}>{answer.isGrading ? "Grading answer…" : answer.submitted === null ? "Submit and grade" : "Submit and grade again"}</button>
                                <span role="status" aria-live="polite">
                                  {answer.isGrading ? "Checking your answer against the rubric and paper section…" : isCurrentGrade ? answer.persistence === "saving" ? "Feedback is ready; saving this attempt…" : answer.persistence === "saved" ? "Feedback and attempt saved." : answer.persistence === "failed" ? "Feedback is ready, but this attempt was not saved." : "Feedback is ready." : isSaved ? "Response submitted for this question in this tab." : answer.submitted !== null ? "You have changes that are not submitted yet." : ""}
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
                              <button type="button" disabled={questionIndex === 0} onClick={() => setQuestionIndex((current) => current - 1)}>Previous question</button>
                              <span>Question {questionIndex + 1} of {questionSet.questions.length}</span>
                              <button type="button" disabled={questionIndex === questionSet.questions.length - 1} onClick={() => setQuestionIndex((current) => current + 1)}>Next question</button>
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
                    if (hasNextSection) {
                      const nextSection = sections[sectionIndex + 1];
                      setSelectedSectionId(nextSection.id);
                      setGuide(null);
                      setGuideError(null);
                      setQuestionSet(null);
                      setQuestionIndex(0);
                      setAnswers({});
                      gradingSession.current += 1;
                      setActiveView("guide");
                    }
                    transition({ type: "ADVANCE_SECTION", hasNextSection });
                  }}>{hasNextSection ? "Continue to next section" : "Finish paper"}</button>}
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
      {!extraction && <section className={styles.emptyLearning} aria-label="Learning workspace"><p className={styles.eyebrow}>Guide and questions</p><h2>{selectedFile ? "Extract the paper to continue" : "Start with a paper"}</h2><p>{selectedFile ? "Extract its text to see sections and prepare a reading guide." : "Choose a PDF above. The guide and questions will appear here beside the original paper."}</p></section>}
      </div>
      <section className={styles.savedAttempts} aria-labelledby="paper-results-heading">
        <h2 id="paper-results-heading">Paper learning results</h2>
        <p>New saved attempts belong to your account and appear when you sign in on another device.</p>
        <p><Link href="/data-handling">Paper data and retention notice</Link></p>
        {savedAttempts.length > 0 && !attemptsLoading && !attemptsError && (
          <button type="button" className={styles.deleteButton} disabled={deletingAllAttempts || deletingAttemptId !== null} onClick={() => void deleteSavedAttempts()}>
            {deletingAllAttempts ? "Deleting all attempts…" : "Delete all saved attempts in my account"}
          </button>
        )}
        {deleteFeedback && <p role="status">{deleteFeedback}</p>}
        {deleteError && <p role="alert">{deleteError}</p>}
        {legacyCount > 0 && !attemptsLoading && !attemptsError && (
          <div className={styles.legacyClaim}>
            <p>{legacyCount} older attempt{legacyCount === 1 ? "" : "s"} are still tied to this browser profile. Its cookie proves access to those attempts, but does not prove who originally saved them. Another person using this browser profile could claim them. Claim only attempts that belong to you.</p>
            <button type="button" className={styles.retryGrade} disabled={isClaimingLegacy} onClick={() => void claimLegacyAttempts()}>
              {isClaimingLegacy ? "Claiming…" : "Claim older attempts for my account"}
            </button>
          </div>
        )}
        {claimFeedback && <p role="status">{claimFeedback}</p>}
        {!selectedPaperId ? <p>Select and extract a paper to view its learning results.</p> : attemptsLoading ? <p role="status">Loading saved results…</p> : attemptsError ? <div role="alert"><p>{attemptsError}</p><button type="button" className={styles.retryGrade} onClick={() => void refreshAttempts()}>Retry loading</button></div> : paperResults && paperResults.questionsAnswered === 0 ? <p>No saved attempts for this paper yet.</p> : paperResults && (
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
      </section>
    </div>
  );
}

function GuideItem({ item }: { item: { text: string; sourceEvidence: string } }) {
  return <>{item.text}<details className={styles.guideEvidence}><summary>Source evidence</summary><blockquote>{item.sourceEvidence}</blockquote></details></>;
}

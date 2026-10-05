"use client";

import { useId, useRef, useState, type ChangeEvent } from "react";
import { formatFileSize, validatePaperFile } from "../lib/paper-file";
import { extractPaper, type PaperExtractionResult } from "../lib/pdf-extraction";
import { splitIntoSections } from "../lib/paper-sections";
import { QuestionSetSchema, type QuestionSet } from "../lib/questions";
import styles from "./paper-upload.module.css";

type LocalAnswer = {
  draft: string;
  submitted: string | null;
};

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
  const extractionRequest = useRef(0);
  const questionGenerationRequest = useRef(0);
  const id = useId();
  const fileInputId = `${id}-paper`;
  const descriptionId = `${id}-description`;
  const selectionId = `${id}-selection`;
  const errorId = `${id}-error`;
  const controlLabel = selectedFile ? "Replace paper" : "Choose a paper";
  const describedBy = `${descriptionId} ${selectionId}${error ? ` ${errorId}` : ""}`;
  const sections = extraction?.status === "success" ? splitIntoSections(extraction.text) : [];
  const selectedSection = sections.find(({ id }) => id === selectedSectionId) ?? sections[0];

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
    setError(null);
    setExtraction(null);
    setQuestionSet(null);
    setQuestionIndex(0);
    setAnswers({});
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
      if (request === extractionRequest.current) {
        setExtraction(result);
        setQuestionSet(null);
        setQuestionIndex(0);
        setAnswers({});
        setSelectedSectionId("");
      }
    } finally {
      if (request === extractionRequest.current) setIsExtracting(false);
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
        setQuestionIndex(0);
        setAnswers({});
      }
    } catch (generationError: unknown) {
      if (request === questionGenerationRequest.current) {
        setQuestionSet(null);
        setError(generationError instanceof Error ? generationError.message : "Questions could not be generated. Try again.");
      }
    } finally {
      if (request === questionGenerationRequest.current) setIsGenerating(false);
    }
  }

  return (
    <div className={styles.upload}>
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
        Your PDF stays in this browser. Extraction runs locally in this tab.
      </p>
      {error && <p id={errorId} className={styles.error} role="alert">{error}</p>}
      {selectedFile && (
        <button
          type="button"
          className={styles.extractButton}
          disabled={isExtracting || isGenerating}
          onClick={handleExtraction}
        >
          {isExtracting ? "Extracting text…" : extraction ? "Extract text again" : "Extract text"}
        </button>
      )}
      {extraction && (
        <section className={styles.extraction} aria-label="PDF text extraction result">
          {extraction.status === "success" ? (
            <>
              <p className={styles.extractionStatus} role="status">
                Text extracted from {extraction.filename}.
              </p>
              <div className={styles.sectionList} aria-label="Detected paper sections">
                {sections.map((section) => (
                  <details className={styles.paperSection} key={section.id}>
                    <summary>
                      <span>{section.title}</span>
                      <span className={styles.sectionOrder}>Section {section.order}</span>
                    </summary>
                    <pre className={styles.extractedText}>{section.content}</pre>
                  </details>
                ))}
              </div>
              {sections.length > 0 && (
                <div className={styles.questionGenerator}>
                  <label className={styles.sectionSelectLabel} htmlFor={`${id}-question-section`}>Generate questions from one section</label>
                  <div className={styles.questionControls}>
                    <select
                      id={`${id}-question-section`}
                      className={styles.sectionSelect}
                      value={selectedSection?.id ?? ""}
                      disabled={isGenerating}
                      onChange={(event) => {
                        questionGenerationRequest.current += 1;
                        setSelectedSectionId(event.currentTarget.value);
                        setQuestionSet(null);
                        setQuestionIndex(0);
                        setAnswers({});
                        setError(null);
                        setIsGenerating(false);
                      }}
                    >
                      {sections.map((section) => <option key={section.id} value={section.id}>{section.title}</option>)}
                    </select>
                    <button
                      type="button"
                      className={styles.generateButton}
                      disabled={!selectedSection || isGenerating}
                      onClick={handleQuestionGeneration}
                    >
                      {isGenerating ? "Generating questions…" : questionSet ? "Generate another set" : "Generate questions"}
                    </button>
                  </div>
                  {questionSet && (
                    <section className={styles.questionSet} aria-label="Generated comprehension questions">
                      <p className={styles.questionSetSource}>Questions from {questionSet.sourceSection.title}</p>
                      {(() => {
                        const question = questionSet.questions[questionIndex];
                        const answer = answers[question.id] ?? { draft: "", submitted: null };
                        const isSaved = answer.submitted !== null && answer.submitted === answer.draft;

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
                                setAnswers((current) => ({
                                  ...current,
                                  [question.id]: { draft: answer.draft, submitted: answer.draft },
                                }));
                              }}
                            >
                              <label htmlFor={`${id}-answer-${question.id}`}>Your response</label>
                              <textarea
                                id={`${id}-answer-${question.id}`}
                                value={answer.draft}
                                required
                                onChange={(event) => {
                                  const draft = event.currentTarget.value;
                                  setAnswers((current) => ({
                                    ...current,
                                    [question.id]: {
                                      ...(current[question.id] ?? { draft: "", submitted: null }),
                                      draft,
                                    },
                                  }));
                                }}
                                rows={5}
                                placeholder="Write your response in your own words…"
                              />
                              <div className={styles.answerActions}>
                                <button type="submit" className={styles.submitAnswer}>Submit response</button>
                                <span role="status" aria-live="polite">
                                  {isSaved ? "Response submitted for this question in this tab." : answer.submitted !== null ? "You have changes that are not submitted yet." : ""}
                                </span>
                              </div>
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
    </div>
  );
}

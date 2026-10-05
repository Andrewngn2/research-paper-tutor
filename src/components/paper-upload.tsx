"use client";

import { useId, useRef, useState, type ChangeEvent } from "react";
import { formatFileSize, validatePaperFile } from "../lib/paper-file";
import { extractPaper, type PaperExtractionResult } from "../lib/pdf-extraction";
import { splitIntoSections } from "../lib/paper-sections";
import styles from "./paper-upload.module.css";

export default function PaperUpload() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [extraction, setExtraction] = useState<PaperExtractionResult | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const extractionRequest = useRef(0);
  const id = useId();
  const fileInputId = `${id}-paper`;
  const descriptionId = `${id}-description`;
  const selectionId = `${id}-selection`;
  const errorId = `${id}-error`;
  const controlLabel = selectedFile ? "Replace paper" : "Choose a paper";
  const describedBy = `${descriptionId} ${selectionId}${error ? ` ${errorId}` : ""}`;
  const sections = extraction?.status === "success" ? splitIntoSections(extraction.text) : [];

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
    setIsExtracting(false);
    extractionRequest.current += 1;
  }

  async function handleExtraction() {
    if (!selectedFile || isExtracting) return;
    const request = ++extractionRequest.current;
    setIsExtracting(true);
    setError(null);

    try {
      const result = await extractPaper(selectedFile);
      if (request === extractionRequest.current) setExtraction(result);
    } finally {
      if (request === extractionRequest.current) setIsExtracting(false);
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
          disabled={isExtracting}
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

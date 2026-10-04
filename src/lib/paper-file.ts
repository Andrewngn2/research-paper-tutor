const allowedPdfTypes = new Set([
  "application/pdf",
  "application/octet-stream",
  "",
]);

/** Checks selection metadata only; PDF contents are validated by later extraction. */
export function validatePaperFile(
  file: Pick<File, "name" | "type" | "size">,
): string | null {
  if (!file.name.toLowerCase().endsWith(".pdf") || !allowedPdfTypes.has(file.type)) {
    return "Choose a PDF file with a .pdf filename.";
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return "This PDF is empty. Choose a file that contains data.";
  }

  return null;
}

/** Displays browser file sizes in 1024-byte units with at most one decimal place. */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    throw new RangeError("File size must be a finite, nonnegative number.");
  }

  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  const formatted = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 1,
  }).format(value);

  return `${formatted} ${units[unitIndex]}`;
}

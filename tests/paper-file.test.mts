import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatFileSize, validatePaperFile } from "../src/lib/paper-file.ts";

describe("PDF selection metadata", () => {
  for (const type of ["application/pdf", "application/octet-stream", ""]) {
    it(`accepts a nonempty PDF with MIME ${JSON.stringify(type)}`, () => {
      assert.equal(validatePaperFile({ name: "paper.pdf", type, size: 128 }), null);
    });
  }

  it("accepts case-insensitive PDF extensions and Unicode filenames", () => {
    assert.equal(
      validatePaperFile({ name: "研究 PAPER.PdF", type: "application/pdf", size: 1 }),
      null,
    );
  });

  for (const name of ["paper.txt", "paper.pdf.exe", "paper", "", "paper.pdf "]) {
    it(`rejects non-PDF filename ${JSON.stringify(name)} even with PDF MIME`, () => {
      assert.match(
        validatePaperFile({ name, type: "application/pdf", size: 128 }) ?? "",
        /Choose a PDF file/,
      );
    });
  }

  for (const type of ["text/plain", "image/png", "application/msword"]) {
    it(`rejects conflicting MIME ${type} with a PDF filename`, () => {
      assert.match(
        validatePaperFile({ name: "paper.pdf", type, size: 128 }) ?? "",
        /Choose a PDF file/,
      );
    });
  }

  it("rejects a zero-byte PDF with an actionable message", () => {
    assert.match(
      validatePaperFile({ name: "paper.pdf", type: "application/pdf", size: 0 }) ?? "",
      /empty.*Choose a file that contains data/,
    );
  });

  it("rejects invalid size metadata without applying an arbitrary maximum", () => {
    for (const size of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.notEqual(
        validatePaperFile({ name: "paper.pdf", type: "application/pdf", size }),
        null,
      );
    }

    assert.equal(
      validatePaperFile({ name: "large.pdf", type: "application/pdf", size: 2 ** 40 }),
      null,
    );
  });

  it("does not inspect or certify PDF contents", () => {
    const renamedText = new File(["ordinary text"], "renamed.pdf", { type: "" });
    assert.equal(validatePaperFile(renamedText), null);
  });
});

describe("file size display", () => {
  const cases: Array<[number, string]> = [
    [0, "0 B"],
    [1, "1 B"],
    [1023, "1,023 B"],
    [1024, "1 KB"],
    [1536, "1.5 KB"],
    [2 ** 20, "1 MB"],
    [2 ** 20 + 2 ** 19, "1.5 MB"],
    [2 ** 30, "1 GB"],
    [2 ** 40, "1 TB"],
    [2 ** 50, "1,024 TB"],
  ];

  for (const [bytes, expected] of cases) {
    it(`formats ${bytes} bytes as ${expected}`, () => {
      assert.equal(formatFileSize(bytes), expected);
    });
  }

  it("rounds to one decimal place", () => {
    assert.equal(formatFileSize(1264), "1.2 KB");
    assert.equal(formatFileSize(1290), "1.3 KB");
  });

  it("rejects invalid sizes instead of displaying misleading metadata", () => {
    for (const bytes of [-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      assert.throws(() => formatFileSize(bytes), RangeError);
    }
  });
});

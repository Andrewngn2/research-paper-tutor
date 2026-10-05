# Standard sample paper

- **Title:** The citation advantage of linking publications to research data
- **Authors:** Giovanni Colavizza, Iain Hrynaszkiewicz, Isla Staden, Kirstie Whitaker, and Barbara McGillivray
- **Source:** [PLOS ONE article](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0230416); [PDF](https://journals.plos.org/plosone/article/file?id=10.1371/journal.pone.0230416&type=printable)
- **Reuse terms:** The article states that it is distributed under the Creative Commons Attribution License (CC BY), allowing reuse with attribution. PLOS identifies this license as CC BY 4.0 in its [license policy](https://journals.plos.org/plosone/s/licenses-and-copyright). The paper's copyright notice confirms the article-level license. The fixture retains the title and author attribution above.
- **SHA-256:** `5cc84f6ff332a7f23c03aa9023944d54eacc2bf3774290c80c899d75f1a8a423`

## Parser and execution placement

T0003 uses `pdfjs-dist` (PDF.js), a focused PDF text parser with a browser build and a Node-compatible legacy build. The browser reads the selected `File` into memory and parses its bytes in the same tab; there is no extraction endpoint or server upload. PDF.js's worker runs locally as part of the browser bundle. The legacy build is used only by Node-based focused tests. Text is collected in page order and line breaks reported by PDF.js are retained.

PDF.js extracts selectable text. Image-only or scanned pages return an explicit no-text result that explains OCR is unavailable. OCR, section detection, and remote processing are outside T0003.

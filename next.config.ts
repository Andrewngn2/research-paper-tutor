import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep the repository's maintained AGENTS.md unchanged during development.
  agentRules: false,
  // PDF.js resolves its Node worker relative to the installed package at runtime.
  serverExternalPackages: ["pdfjs-dist"],
  outputFileTracingIncludes: {
    "/api/arxiv": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"],
    // The routes that run ingestion steps; build_pdf (T0046) parses PDFs on the server.
    "/api/research/papers": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"],
    "/api/internal/ingestion/run": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"],
  },
};

export default nextConfig;

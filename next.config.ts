import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep the repository's maintained AGENTS.md unchanged during development.
  agentRules: false,
  // PDF.js resolves its Node worker relative to the installed package at runtime.
  serverExternalPackages: ["pdfjs-dist"],
  outputFileTracingIncludes: {
    "/api/arxiv": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"],
  },
};

export default nextConfig;

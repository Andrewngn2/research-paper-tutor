import type { NextConfig } from "next";

/**
 * Sent on every response (T0093). The CSP only has directives that can't break the app: no framing (clickjacking),
 * no plugins, no <base> or form-target hijacking. A script-src policy needs nonces or hashes (F144).
 */
export const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), browsing-topics=()" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  // The dev badge covers a control in every corner (Settings, the composer's send button). Errors still open the overlay.
  devIndicators: false,
  // Keep the repository's maintained AGENTS.md unchanged during development.
  agentRules: false,
  // Both load files relative to their installed package at runtime: PDF.js its Node worker, PGlite its WebAssembly.
  serverExternalPackages: ["pdfjs-dist", "@electric-sql/pglite", "@electric-sql/pglite-pgvector"],
  outputFileTracingIncludes: {
    "/api/arxiv": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"],
    // The routes that start ingestion jobs; build_pdf (T0046) parses PDFs on the server.
    "/api/research/papers": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"],
    "/api/research/ingestions/[id]": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"],
  },
};

export default nextConfig;

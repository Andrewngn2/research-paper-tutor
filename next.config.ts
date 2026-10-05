import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep the repository's maintained AGENTS.md unchanged during development.
  agentRules: false,
};

export default nextConfig;

/**
 * T0053, T0142: the research workspace page (`/dashboard/research`) is on unless the server sets
 * `RESEARCH_WORKSPACE_ENABLED=false`. Read on the server at request time; it is never sent to the browser. While it
 * is off the page answers 404 and the dashboard does not link to it. The research API routes are not gated by it.
 */
export function isResearchWorkspaceEnabled(environment: Readonly<Record<string, string | undefined>>): boolean {
  return environment.RESEARCH_WORKSPACE_ENABLED?.trim().toLowerCase() !== "false";
}

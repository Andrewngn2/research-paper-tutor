/**
 * The tutor's mark in a conversation: the HUGRPT smiley in miniature beside every answer, so answers read as
 * coming from the tutor rather than from you. Styled by `.ws-agent-mark` in app/workspace.css.
 */
export default function AgentMark() {
  return <span className="ws-agent-mark" aria-hidden="true"><svg viewBox="0 0 12 8"><path d="M2 1h2v2H2zM8 1h2v2H8zM1 5h1v1h1v1h6V6h1V5h1v1h-1v1H9v1H3V7H2V6H1z" /></svg></span>;
}

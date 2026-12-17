import styles from "./ai-setup-card.module.css";

/** Where a free Gemini API key is created. */
export const GEMINI_KEY_URL = "https://aistudio.google.com/apikey";

/**
 * T0142: shown on the workspace home while the server has no `GEMINI_API_KEY`, so a first run explains the one
 * required setting instead of failing on the first AI request. Saved papers and progress still open without it.
 */
export default function AiSetupCard() {
  return (
    <section className={styles.card} aria-labelledby="ai-setup-title">
      <h2 id="ai-setup-title" className={styles.title}>Add a Gemini API key to start learning</h2>
      <p className={styles.body}>
        HUGRPT uses Google Gemini to build lessons, ask questions and grade answers. The free tier is enough.
      </p>
      <ol className={styles.steps}>
        <li>
          Create a key in{" "}
          <a href={GEMINI_KEY_URL} target="_blank" rel="noreferrer">Google AI Studio</a>.
        </li>
        <li>Paste it after <code>GEMINI_API_KEY=</code> in <code>.env.local</code> in the project folder.</li>
        <li>Stop the server and run <code>npm run dev</code> again, then reload this page.</li>
      </ol>
      <p className={styles.note}>
        The key stays on this computer. Paper text you study is sent to Gemini to generate lessons and grades.
      </p>
    </section>
  );
}

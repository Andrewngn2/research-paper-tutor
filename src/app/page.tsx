import Link from "next/link";

export default function Home() {
  return (
    <div className="page-shell">
      <header className="site-header">
        <Link className="wordmark" href="/" aria-label="Research Paper Tutor home">
          <span className="brand-mark" aria-hidden="true">R</span>
          Research Paper Tutor
        </Link>
        <span className="edition">A space for understanding</span>
      </header>

      <main>
        <section className="intro" aria-labelledby="intro-title">
          <p className="eyebrow">Read with curiosity</p>
          <h1 id="intro-title">Make sense of<br />the science.</h1>
          <p className="description">
            A place to work through research papers, one section at a time.
            Guided reading, thoughtful questions, and useful feedback will help
            you build a deeper understanding.
          </p>
        </section>

        <section className="paper-card" aria-labelledby="paper-title">
          <div className="card-heading">
            <p className="eyebrow">Your starting point</p>
            <span className="availability">Coming soon</span>
          </div>
          <h2 id="paper-title">Bring a paper. Begin to understand.</h2>
          <p className="card-description">
            Your reading journey will start with a research paper PDF.
          </p>
          <div className="upload-placeholder">
            <svg className="paper-icon" viewBox="0 0 48 48" fill="none" aria-hidden="true">
              <path d="M13 6h15l9 9v27H13V6Z" />
              <path d="M28 6v10h9M19 24h12M19 30h12M19 36h7" />
            </svg>
            <h3>A home for your next paper</h3>
            <p>PDF selection will be available here soon.</p>
            <button type="button" disabled>Choose a paper</button>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <span>Research Paper Tutor</span>
        <span>One paper. One section. A deeper understanding.</span>
      </footer>
    </div>
  );
}

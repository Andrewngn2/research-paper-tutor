"use client";

import Link from "next/link";
import { stagger } from "animejs";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useDemo, type Demo, type DemoPlayback } from "./landing-demo";
import AuthNav from "./auth-nav";
import BrandLogo from "./brand-logo";
import GuideLinks from "./guide-links";

/*
 * The landing page walks through the learning loop in the order a reader meets it: paste a paper, learn the words,
 * explain the section, see what stuck, and go round again. Every illustration is a mock of the real workspace, hidden
 * from assistive technology; a visually hidden description beside it says what it shows. Each demo has a pause button
 * in its window bar (WCAG 2.2.2), the one part of the mock that stays in the accessibility tree.
 */

const ARXIV_CATEGORIES = ["cs.LG", "cs.CL", "cs.CV", "stat.ML", "q-bio.NC", "physics.comp-ph", "math.PR", "econ.EM", "astro-ph.CO", "quant-ph"];

const LOOP = [
  { key: "read", label: "read the section" },
  { key: "learn", label: "learn its words" },
  { key: "explain", label: "explain it back" },
  { key: "review", label: "review what slipped" },
] as const;

/** The demo's pause/play button. Its label names the action and the demo, so no `aria-pressed` (it would read "pressed, Play"). */
function DemoToggle({ name, playback }: { name: string; playback: DemoPlayback }) {
  return (
    <button type="button" className="lp-demo-toggle" onClick={playback.toggle}>
      <svg viewBox="0 0 10 10" aria-hidden="true">{playback.paused ? <path d="M2.5 1.5v7l6-3.5z" /> : <path d="M2 1.5h2v7H2zm4 0h2v7H6z" />}</svg>
      <span className="lp-sr">{playback.paused ? "Play" : "Pause"} {name} demo</span>
    </button>
  );
}

/** One window of the app: traffic lights, a tab strip and a body, plus the demo cursor that "uses" it and its pause button. */
function AppWindow({ tabs, children, className, demoRef, demo }: { tabs: string[]; children: ReactNode; className?: string; demoRef?: RefObject<HTMLDivElement | null>; demo?: { name: string; playback: DemoPlayback } }) {
  return (
    <div ref={demoRef} className={`lp-window${className ? ` ${className}` : ""}`}>
      <div className="lp-window-bar">
        <span className="lp-lights" aria-hidden="true"><i /><i /><i /></span>
        <span className="lp-tabs" aria-hidden="true">{tabs.map((tab, index) => <span key={tab} data-active={index === 0 || undefined}>{tab}</span>)}</span>
        {demo && <DemoToggle name={demo.name} playback={demo.playback} />}
      </div>
      <div className="lp-window-body" aria-hidden="true">{children}</div>
      {demoRef && <span className="lp-cursor" data-demo-cursor="" aria-hidden="true"><svg viewBox="0 0 16 20"><path d="M1 1v15l4-3.6 2.7 6.1 2.4-1-2.7-6H14z" /></svg></span>}
    </div>
  );
}

/** Shows or hides a demo element, and plays its entrance when shown. */
function reveal(demo: Demo, target: HTMLElement, distance = 6) {
  target.hidden = false;
  return demo.play(target, { opacity: [0, 1], translateY: [distance, 0], duration: 360, ease: "outCubic" });
}
function conceal(...targets: HTMLElement[]) {
  for (const target of targets) { target.hidden = true; target.style.opacity = ""; target.style.transform = ""; }
}

function MockSidebar({ active }: { active: string }) {
  const papers = [
    { title: "Attention Is All You Need", meta: "Answering questions · now" },
    { title: "Denoising Diffusion Models", meta: "Lesson ready · 2d" },
    { title: "Scaling Laws for Language Models", meta: "Paper complete · 1w" },
    { title: "Neural Ordinary Differential Eqs.", meta: "3 of 9 sections · 2w" },
  ];
  return (
    <div className="lp-m-sidebar">
      <span className="lp-m-new">+ New paper</span>
      <span className="lp-m-search">Search papers</span>
      <span className="lp-m-label">Papers</span>
      {papers.map((paper) => (
        <span key={paper.title} className="lp-m-paper" data-active={paper.title === active || undefined}>
          <b>{paper.title}</b>
          <small>{paper.meta}</small>
        </span>
      ))}
      <span className="lp-m-foot"><span className="lp-m-flame" />4 day streak<em>38 left</em></span>
    </div>
  );
}

const MAP_SECTIONS = ["Abstract", "1 Introduction", "2 Background", "3 Model Architecture", "3.2 Attention", "4 Why Self-Attention", "5 Training", "6 Results"];

function SectionMap({ current }: { current: number }) {
  return (
    <div className="lp-m-map">
      <span className="lp-m-label">Sections</span>
      <ol>
        {MAP_SECTIONS.map((section, index) => <li key={section} data-d="map-item" data-state={index < current ? "past" : index === current ? "current" : undefined}>{section}</li>)}
      </ol>
    </div>
  );
}

function setMap(demo: Demo, current: number) {
  demo.all("map-item").forEach((item, index) => {
    if (index < current) item.dataset.state = "past";
    else if (index === current) item.dataset.state = "current";
    else delete item.dataset.state;
  });
}

const HERO_ANSWER = "How closely the query lines up with that value’s key. A better match gives a bigger weight.";
const HERO_FEEDBACK = "Right idea: the weight comes from how well the query matches each key. Add why the scores are scaled before the softmax.";

/** Hero: answering a checkpoint question, getting feedback, then moving on to the next section. */
function HeroMock() {
  const ref = useRef<HTMLDivElement>(null);
  const playback = useDemo(ref, async (demo) => {
    await demo.wait(700);
    const field = demo.el("field");
    await demo.point(field, { dx: -60 });
    await demo.click(field);
    field.dataset.focus = "true";
    await demo.type(demo.el("answer"), HERO_ANSWER, 26);
    await demo.wait(300);
    const submit = demo.el("submit");
    await demo.point(submit);
    await demo.click(submit);
    delete field.dataset.focus;
    submit.dataset.busy = "true";
    demo.el("submit-label").textContent = "Grading…";
    await demo.wait(1200);
    delete submit.dataset.busy;
    demo.el("submit-label").textContent = "Feedback saved";
    const feedback = demo.el("feedback");
    await reveal(demo, feedback);
    await demo.stream(demo.el("feedback-text"), HERO_FEEDBACK, 12);
    await reveal(demo, demo.el("concepts"), 4);
    await demo.wait(1600);
    const next = demo.all("map-item")[5];
    await demo.point(next, { dx: -20 });
    await demo.click(next);
    setMap(demo, 5);
    demo.el("pill").textContent = "Reading";
    demo.el("section-name").textContent = "4 Why Self-Attention";
    await demo.wait(1600);
  }, {
    reset: (demo) => {
      demo.el("answer").textContent = "";
      demo.el("submit-label").textContent = "Submit and grade";
      demo.el("pill").textContent = "Answering questions";
      demo.el("section-name").textContent = "3.2 Attention";
      demo.el("feedback-text").textContent = "";
      conceal(demo.el("feedback"), demo.el("concepts"));
      setMap(demo, 4);
    },
    finish: (demo) => {
      demo.el("answer").textContent = HERO_ANSWER;
      demo.el("submit-label").textContent = "Submit and grade";
      demo.el("pill").textContent = "Answering questions";
      demo.el("section-name").textContent = "3.2 Attention";
      conceal(demo.el("feedback"), demo.el("concepts"));
      setMap(demo, 4);
    },
  });
  return (
    <AppWindow tabs={["Attention Is All You Need", "Library", "Results"]} className="lp-window--hero" demoRef={ref} demo={{ name: "workspace", playback }}>
      <div className="lp-m-app">
        <MockSidebar active="Attention Is All You Need" />
        <div className="lp-m-main">
          <div className="lp-m-header">
            <span className="lp-m-title">Attention Is All You Need</span>
            <span className="lp-m-pill"><i /><span data-d="pill">Answering questions</span></span>
          </div>
          <div className="lp-m-columns">
            <div className="lp-m-read">
              <span className="lp-m-section" data-d="section-name">3.2 Attention</span>
              <p>An attention function maps a query and a set of key–value pairs to an output. The output is a weighted sum of the values, where <mark>each weight comes from how well the query matches its key</mark>.</p>
              <p>Running several of these in parallel lets the model look at different kinds of relationship at once.</p>
            </div>
            <div className="lp-dock">
              <span className="lp-dock-meta">Question 2 of 4 / conceptual</span>
              <p className="lp-dock-q">In your own words, what decides how much each value contributes to the output?</p>
              <div className="lp-dock-answer" data-d="field">
                <span className="lp-dock-label">Your answer</span>
                <p data-d="answer">{HERO_ANSWER}</p>
              </div>
              <div className="lp-dock-foot"><span>⌘ ↵ submits</span><span className="lp-btn-ink" data-d="submit"><span className="lp-spin-dot" /><span data-d="submit-label">Submit and grade</span></span></div>
              <div className="lp-dock-feedback" data-d="feedback" hidden>
                <span className="lp-dock-label">Feedback / 2 of 3</span>
                <p data-d="feedback-text" />
                <div className="lp-concepts lp-concepts--inline" data-d="concepts" hidden>
                  <div><span data-tone="good">Correct</span></div>
                  <div><span data-tone="miss">Missing</span></div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <SectionMap current={4} />
      </div>
    </AppWindow>
  );
}

const IMPORT_URL = "arxiv.org/abs/1706.03762";
const OUTLINE = [
  { title: "Abstract", note: "1 min" },
  { title: "1 Introduction", note: "4 min" },
  { title: "2 Background", note: "3 min" },
  { title: "3 Model Architecture", note: "9 min" },
  { title: "References", note: "skipped", skipped: true },
];

/** Step one: pasting an arXiv link and watching the paper split into sections. */
function ImportMock() {
  const ref = useRef<HTMLDivElement>(null);
  const playback = useDemo(ref, async (demo) => {
    await demo.wait(600);
    const composer = demo.el("composer");
    await demo.point(composer, { dx: -80 });
    await demo.click(composer);
    composer.dataset.focus = "true";
    await demo.type(demo.el("url"), IMPORT_URL, 20);
    await demo.wait(250);
    const explore = demo.el("explore");
    await demo.point(explore);
    await demo.click(explore);
    delete composer.dataset.focus;
    const status = demo.el("status");
    demo.el("status-text").textContent = "Fetching from arXiv…";
    await reveal(demo, status, 3);
    await demo.wait(900);
    demo.el("status-text").textContent = "Splitting into sections…";
    for (const row of demo.all("row")) {
      await demo.wait(260);
      await reveal(demo, row, 4);
    }
    conceal(status);
    await demo.wait(500);
    const pick = demo.all("row")[3];
    await demo.point(pick, { dx: -60 });
    await demo.click(pick);
    pick.dataset.selected = "true";
    await demo.wait(1500);
  }, {
    reset: (demo) => {
      demo.el("url").textContent = "";
      conceal(demo.el("status"), ...demo.all("row"));
      for (const row of demo.all("row")) delete row.dataset.selected;
    },
    finish: (demo) => {
      demo.el("url").textContent = IMPORT_URL;
      conceal(demo.el("status"));
      for (const row of demo.all("row")) { row.hidden = false; delete row.dataset.selected; }
    },
  });
  return (
    <AppWindow tabs={["New paper"]} demoRef={ref} demo={{ name: "import", playback }}>
      <div className="lp-m-import">
        <p className="lp-m-display">Which paper are you reading?</p>
        <div className="lp-composer" data-d="composer"><span data-d="url" data-placeholder="Paste an arXiv link">{IMPORT_URL}</span><span className="lp-btn-ink" data-d="explore">Explore paper</span></div>
        <p className="lp-m-status" data-d="status" hidden><span className="lp-spin" /><span data-d="status-text">Splitting into sections…</span></p>
        <ul className="lp-outline">
          {OUTLINE.map((item) => <li key={item.title} data-d="row" data-skipped={item.skipped || undefined}><span className="lp-check" />{item.title}<em>{item.note}</em></li>)}
        </ul>
      </div>
    </AppWindow>
  );
}

/** Step two: the lesson marks its key terms one by one, then moves on to the reading. */
function LessonMock() {
  const ref = useRef<HTMLDivElement>(null);
  const playback = useDemo(ref, async (demo) => {
    await demo.wait(500);
    for (const term of demo.all("term")) {
      await reveal(demo, term, 6);
      term.dataset.marked = "true";
      await demo.wait(520);
    }
    await demo.point(demo.all("term")[2], { dy: -10 });
    await demo.wait(700);
    await reveal(demo, demo.el("quote"), 4);
    await demo.wait(900);
    const next = demo.el("continue");
    await demo.point(next);
    await demo.click(next);
    demo.el("step-words").dataset.state = "done";
    demo.el("step-read").dataset.state = "current";
    await demo.wait(1600);
  }, {
    reset: (demo) => {
      conceal(...demo.all("term"), demo.el("quote"));
      for (const term of demo.all("term")) delete term.dataset.marked;
      demo.el("step-words").dataset.state = "current";
      delete demo.el("step-read").dataset.state;
    },
    finish: (demo) => {
      for (const term of [...demo.all("term"), demo.el("quote")]) term.hidden = false;
      for (const term of demo.all("term")) term.dataset.marked = "true";
      demo.el("step-words").dataset.state = "done";
      demo.el("step-read").dataset.state = "current";
    },
  });
  const terms = [
    { name: "query", body: "What the model is looking for at this position." },
    { name: "key", body: "What each position offers to be matched against." },
    { name: "softmax", body: "Turns match scores into weights that add up to one." },
  ];
  return (
    <AppWindow tabs={["Lesson: 3.2 Attention"]} demoRef={ref} demo={{ name: "lesson", playback }}>
      <div className="lp-m-lesson">
        <ol className="lp-steps"><li data-d="step-words" data-state="done">Words</li><li data-d="step-read" data-state="current">Read</li><li>Check</li><li>Recap</li></ol>
        <div className="lp-terms">
          {terms.map((term) => <div key={term.name} data-d="term" data-marked="true"><b><mark>{term.name}</mark></b><p>{term.body}</p></div>)}
        </div>
        <blockquote className="lp-quote" data-d="quote">“…compute the dot products of the query with all keys…”</blockquote>
        <div className="lp-row"><span className="lp-link">I’m stuck on this</span><span className="lp-btn-ink" data-d="continue">Continue to reading</span></div>
      </div>
    </AppWindow>
  );
}

const FEEDBACK_BODY = "You have the core idea: the weight comes from how well the query matches the key. The paper also scales the scores before the softmax, and your answer doesn’t say why.";

/** Step three: feedback written out against the paper, then its concepts and the quote it relies on. */
function FeedbackMock() {
  const ref = useRef<HTMLDivElement>(null);
  const playback = useDemo(ref, async (demo) => {
    await demo.wait(400);
    const status = demo.el("checking");
    await reveal(demo, status, 3);
    await demo.wait(1300);
    conceal(status);
    await demo.stream(demo.el("body"), FEEDBACK_BODY, 12);
    for (const concept of demo.all("concept")) {
      await demo.wait(180);
      await reveal(demo, concept, 4);
    }
    await reveal(demo, demo.el("quote"), 4);
    await demo.wait(900);
    await demo.point(demo.el("challenge"));
    await demo.wait(900);
    const next = demo.el("next");
    await demo.point(next);
    await demo.click(next);
    await demo.wait(1200);
  }, {
    reset: (demo) => {
      demo.el("body").textContent = "";
      conceal(...demo.all("concept"), demo.el("quote"), demo.el("checking"));
    },
    finish: (demo) => {
      demo.el("body").textContent = FEEDBACK_BODY;
      conceal(demo.el("checking"));
      for (const piece of [...demo.all("concept"), demo.el("quote")]) piece.hidden = false;
    },
  });
  return (
    <AppWindow tabs={["Checkpoint: 3.2 Attention"]} demoRef={ref} demo={{ name: "feedback", playback }}>
      <div className="lp-m-feedback">
        <div className="lp-dock lp-dock--flat">
          <span className="lp-dock-meta">Question 2 of 4 / conceptual / feedback 2 of 3</span>
          <p className="lp-dock-q">What decides how much each value contributes to the output?</p>
          <p className="lp-m-status" data-d="checking" hidden><span className="lp-spin" />Checking your answer against the paper…</p>
          <p className="lp-m-body" data-d="body">{FEEDBACK_BODY}</p>
          <div className="lp-concepts">
            <div data-d="concept"><span data-tone="good">Correct</span><p>Weights come from query–key match</p></div>
            <div data-d="concept"><span data-tone="miss">Missing</span><p>Scaling by √d keeps the softmax from saturating</p></div>
            <div data-d="concept"><span data-tone="wrong">Misconception</span><p>None found</p></div>
          </div>
          <blockquote className="lp-quote" data-d="quote">“…the dot products grow large in magnitude…”</blockquote>
          <div className="lp-row"><span className="lp-link" data-d="challenge">Challenge this grade</span><span className="lp-btn-outline" data-d="next">Next question</span></div>
        </div>
      </div>
    </AppWindow>
  );
}

const HEAT = Array.from({ length: 7 * 16 }, (_, index) => {
  const seed = (index * 37 + 11) % 23;
  return seed > 18 ? 4 : seed > 14 ? 3 : seed > 10 ? 2 : seed > 7 ? 1 : 0;
});
const RESULTS_STATS = [{ key: "answered", value: 42, suffix: "" }, { key: "average", value: 78, suffix: "%" }];

/** Step four: the numbers count up, the year fills in, and a day is checked. */
function ResultsMock() {
  const ref = useRef<HTMLDivElement>(null);
  const playback = useDemo(ref, async (demo) => {
    await demo.wait(400);
    const counts = RESULTS_STATS.map((stat) => ({ node: demo.el(stat.key), stat }));
    const cells = demo.all("cell");
    const progress = { t: 0 };
    await Promise.all([
      demo.play(progress, {
        t: 1, duration: 1100, ease: "outExpo",
        onUpdate: () => { for (const { node, stat } of counts) node.textContent = `${Math.round(stat.value * progress.t)}${stat.suffix}`; },
      }),
      demo.play(cells, { opacity: [0, 1], scale: [0.6, 1], duration: 380, delay: stagger(9, { grid: [7, 16], from: "last" }), ease: "outQuart" }),
    ]);
    await demo.wait(500);
    const bright = cells.find((cell) => cell.dataset.level === "4") ?? cells[cells.length - 1];
    await demo.point(bright);
    const tip = demo.el("tip");
    await reveal(demo, tip, 3);
    await demo.wait(1300);
    conceal(tip);
    const synth = demo.el("synthesis");
    await demo.point(synth);
    await demo.click(synth);
    await demo.wait(1200);
  }, {
    reset: (demo) => {
      for (const stat of RESULTS_STATS) demo.el(stat.key).textContent = `0${stat.suffix}`;
      for (const cell of demo.all("cell")) { cell.style.opacity = "0"; cell.style.transform = ""; }
      conceal(demo.el("tip"));
    },
    finish: (demo) => {
      for (const stat of RESULTS_STATS) demo.el(stat.key).textContent = `${stat.value}${stat.suffix}`;
      for (const cell of demo.all("cell")) { cell.style.opacity = ""; cell.style.transform = ""; }
      conceal(demo.el("tip"));
    },
  });
  return (
    <AppWindow tabs={["Results"]} demoRef={ref} demo={{ name: "results", playback }}>
      <div className="lp-m-results">
        <div className="lp-stats">
          <div><em>Answered</em><b data-d="answered">42</b></div>
          <div><em>Average</em><b data-d="average">78%</b></div>
          <div><em>Worth revisiting</em><p>Positional encoding, label smoothing</p></div>
        </div>
        <div className="lp-heat-wrap">
          <div className="lp-heat" aria-hidden="true">{HEAT.map((level, index) => <i key={index} data-d="cell" data-level={level} />)}</div>
          <span className="lp-heat-tip" data-d="tip" hidden>3 answers, Tue Nov 18</span>
        </div>
        <div className="lp-row"><span className="lp-link">Your paper summary</span><span className="lp-btn-ink" data-d="synthesis">Start paper synthesis</span></div>
      </div>
    </AppWindow>
  );
}

/**
 * The loop as a circle. Once it scrolls into view the circle draws and a dot travels round it one time, all within five
 * seconds (`landing.css`), so unlike the demos it needs no pause button (WCAG 2.2.2). Reduced motion keeps it still.
 */
function LoopDiagram() {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setVisible(true); observer.disconnect(); } }, { threshold: 0.4 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} className="lp-loop" data-visible={visible || undefined} aria-hidden="true">
      <svg viewBox="0 0 400 400">
        <circle className="lp-loop-track" cx="200" cy="200" r="150" />
        <circle className="lp-loop-draw" cx="200" cy="200" r="150" pathLength="1" />
        <g className="lp-loop-runner"><circle cx="200" cy="50" r="6" /></g>
        {[0, 1, 2, 3].map((index) => {
          const angle = (index * Math.PI) / 2 - Math.PI / 2;
          return <circle key={index} className="lp-loop-node" cx={200 + 150 * Math.cos(angle)} cy={200 + 150 * Math.sin(angle)} r="5" />;
        })}
      </svg>
      {LOOP.map((step, index) => <span key={step.key} className={`lp-loop-label lp-loop-label--${index}`}>{step.label}</span>)}
    </div>
  );
}

function Captions({ items }: { items: { title: string; body: string }[] }) {
  return (
    <div className="lp-captions">
      {items.map((item) => <div key={item.title}><h3>{item.title}</h3><p>{item.body}</p></div>)}
    </div>
  );
}

function Step({ id, kicker, title, lede, align = "left", mock, description, captions }: { id: string; kicker: string; title: [string, string]; lede: string; align?: "left" | "center"; mock: ReactNode; description: string; captions: { title: string; body: string }[] }) {
  return (
    <section id={id} className="lp-section" data-align={align} aria-labelledby={`${id}-title`}>
      <div className="lp-section-head">
        <p className="lp-kicker">{kicker}</p>
        <h2 id={`${id}-title`}><span>{title[0]}</span><span>{title[1]}</span></h2>
        <p className="lp-lede">{lede}</p>
      </div>
      <p className="lp-sr">{description}</p>
      <div className="lp-mock">{mock}</div>
      <Captions items={captions} />
    </section>
  );
}

export default function LandingExperience() {
  return (
    <div className="lp">
      <a className="skip-link" href="#main-content">Skip to content</a>
      <header className="lp-nav">
        <Link className="lp-brand" href="/" aria-label="HUGRPT home"><BrandLogo variant="mark" decorative /><span>hugrpt</span></Link>
        <nav aria-label="Main navigation">
          <a href="#loop">how it works</a>
          <Link href="/how-to-read-a-research-paper">guides</Link>
          <Link href="/data-handling">your data</Link>
        </nav>
        <div className="lp-nav-account"><AuthNav /></div>
      </header>

      <main id="main-content" tabIndex={-1} className="lp-frame">
        <section className="lp-hero" aria-labelledby="hero-title">
          <h1 id="hero-title"><span>read research papers</span><span>one section at a time, until</span><span>you can explain them</span></h1>
          <p className="lp-lede">Paste any arXiv paper. HUGRPT teaches each section’s key words, asks you to explain it in your own words, and checks your answer against what the paper actually says.</p>
          <div className="lp-actions">
            <Link className="lp-cta" href="/dashboard">start reading</Link>
            <a className="lp-textlink" href="#loop">see the loop</a>
          </div>
          <p className="lp-sr">Illustration: the workspace with a paper open. The passage is on the left, a question about it on the right, and the paper’s sections listed down the side.</p>
          <div className="lp-mock lp-mock--hero"><HeroMock /></div>
        </section>

        <section className="lp-logos" aria-labelledby="logos-title">
          <h2 id="logos-title">works with any paper on arXiv</h2>
          <ul>{ARXIV_CATEGORIES.map((category) => <li key={category}>{category}</li>)}</ul>
        </section>

        <div id="loop" className="lp-loop-anchor" />
        <Step
          id="paste"
          align="center"
          kicker="step one: bring a paper"
          title={["paste a link, get a paper", "you can finish, section by section"]}
          lede="HUGRPT pulls the full text from arXiv, splits it into sections and skips the references. You choose what to read and in what order."
          mock={<ImportMock />}
          description="Illustration: an arXiv link pasted into the new-paper box, and the paper split into its sections with the references skipped."
          captions={[
            { title: "sections you can finish", body: "Each section is a sitting: a lesson, a passage, four questions. Merge short ones or skip the ones you don’t need." },
            { title: "the original stays beside you", body: "Open the PDF or the passage next to your questions at any point, and ask about a figure by drawing a box around it." },
          ]}
        />
        <Step
          id="learn"
          kicker="step two: learn the words first"
          title={["a short lesson before", "the hard reading starts"]}
          lede="Every section opens with the terms you need, defined from the paper itself, then the passage, then two quick checks."
          mock={<LessonMock />}
          description="Illustration: a lesson defining three key terms, query, key and softmax, with the line from the paper they come from."
          captions={[
            { title: "definitions from the source", body: "Each term links to the sentence it came from, so you can see where the paper says it." },
            { title: "help that’s honest", body: "Ask for help when you’re stuck. It’s marked as help in your recap, so practice and independent answers stay separate." },
          ]}
        />
        <Step
          id="explain"
          kicker="step three: explain it back"
          title={["answer in your own words,", "checked against the paper"]}
          lede="Open questions, not multiple choice. Your answer is graded against a rubric built from the section, and every point of feedback quotes the passage it relies on."
          mock={<FeedbackMock />}
          description="Illustration: feedback on an answer that lists what was correct, what was missing and any misconception, with the quote from the paper it relies on."
          captions={[
            { title: "what you got, what you missed", body: "Feedback separates correct ideas, missing ones and misconceptions, so you know exactly what to reread." },
            { title: "disagree with a grade", body: "Challenge any grade with your reasoning. It’s re-checked against the same passage and both grades are kept." },
          ]}
        />
        <Step
          id="review"
          align="center"
          kicker="step four: see what stuck"
          title={["a record of what you understood,", "not just what you read"]}
          lede="Every answer is saved. Results show what you’ve answered well and what is worth revisiting, and a paper synthesis ties the sections together at the end."
          mock={<ResultsMock />}
          description="Illustration: results showing 42 questions answered, a 78% average, the concepts worth revisiting and a year of daily activity."
          captions={[
            { title: "worth revisiting", body: "Concepts you missed are collected per paper, and a delayed re-check asks about them again a few days later." },
            { title: "one summary per paper", body: "Your answers, the feedback and the paper’s key quotes, gathered on one printable page." },
          ]}
        />

        <section className="lp-close" aria-labelledby="close-title">
          <div className="lp-arc" aria-hidden="true" />
          <p className="lp-kicker">and round again</p>
          <h2 id="close-title"><span>the full loop,</span><span>for every section of every paper</span></h2>
          <p className="lp-lede">Read, learn the words, explain it back, review what slipped. Then the next section.</p>
          <LoopDiagram />
          <Link className="lp-cta" href="/dashboard">start with an arXiv paper</Link>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-footer-links">
          <GuideLinks />
          <p>HUGRPT is an invite-only beta for adults aged 18 or older.</p>
        </div>
        <p className="lp-wordmark" aria-hidden="true">hugrpt</p>
      </footer>
    </div>
  );
}

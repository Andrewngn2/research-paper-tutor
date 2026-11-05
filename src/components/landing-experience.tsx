"use client";

import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent } from "react";
import Link from "next/link";
import AuthNav from "./auth-nav";
import PaperHelixScene from "./paper-helix-scene";
import DescentOrbScene from "./descent-orb-scene";
import DotDoor from "./dot-door";
import { PAPER_HELIX_ATTRIBUTION } from "../lib/paper-helix-images";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";

if (typeof window !== "undefined") {
  gsap.registerPlugin(ScrollTrigger, useGSAP);
}

const steps = [
  { title: "Find your footing" },
  { title: "Follow the idea" },
  { title: "Make it yours" },
];

/** What the app actually does, in the order a student meets it. */
const catalog = [
  { title: "Bring any paper", detail: "Paste an arXiv link or ID, or upload a PDF." },
  { title: "Get your bearings", detail: "A short guide to each section: its goal, key ideas, and terms." },
  { title: "Read beside the source", detail: "The original pages or text stay next to your guide and questions." },
  { title: "Answer, in your own words", detail: "Questions drawn from the section, with a hint when you need one." },
  { title: "Feedback that teaches", detail: "Graded against a rubric, with what you got and what you missed." },
  { title: "Pick up where you left off", detail: "Papers, drafts, and results saved to your account." },
];

const questions = [
  { category: "The mechanism", question: "What makes this idea work?" },
  { category: "The boundaries", question: "Where might it fall apart?" },
  { category: "The connection", question: "How would you explain it?" },
];

const sections = [
  { id: "home", label: "Introduction" },
  { id: "door", label: "The door" },
  { id: "catalog", label: "Inside" },
  { id: "approach", label: "The approach" },
  { id: "perspective", label: "Better questions" },
  { id: "begin", label: "Begin" },
];

const QUESTION_INTERVAL_MS = 4200;
/** Where the descent curve passes under each step (px from the top of the path), so the nodes sit on the line. */
const STEP_DEPTH = [125, 165, 222];

function subscribeReducedMotion(onChange: () => void) {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function getReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function BookMark() {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M16 9c-4-4-9-4-12-3v18c4-1 8 0 12 3 4-3 8-4 12-3V6c-3-1-8-1-12 3Z" />
      <path d="M16 9v18M8 10c2 0 3 1 4 2M20 12c1-1 2-2 4-2" />
    </svg>
  );
}

function Arrow({ direction = "right" }: { direction?: "right" | "left" | "down" }) {
  return (
    <svg className={`arrow arrow--${direction}`} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 12h15M13 5l7 7-7 7" />
    </svg>
  );
}

/** Splits a line into word spans so CSS can stagger them in. */
function Words({ text }: { text: string }) {
  return <>{text.split(" ").map((word, index) => <Fragment key={`${word}-${index}`}>{index > 0 && " "}<span className="word" style={{ "--w": index } as CSSProperties}>{word}</span></Fragment>)}</>;
}

export default function LandingExperience() {
  const root = useRef<HTMLDivElement>(null);
  const heroTrack = useRef<HTMLElement>(null);
  const doorTrack = useRef<HTMLElement>(null);
  const entrancePlayed = useRef(false);
  const [paused, setPaused] = useState(false);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [questionsHeld, setQuestionsHeld] = useState(false);
  const [activeSection, setActiveSection] = useState("home");
  const reducedMotion = useSyncExternalStore(subscribeReducedMotion, getReducedMotion, () => true);
  const motionOff = paused || reducedMotion;
  const question = questions[questionIndex];

  function navigateToSection(event: MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const href = event.currentTarget.getAttribute("href");
    if (!href?.startsWith("#")) return;
    const target = document.getElementById(href.slice(1));
    if (!target) return;
    event.preventDefault();
    const top = window.scrollY + target.getBoundingClientRect().top;
    window.scrollTo({ top: Math.max(0, top - 24), behavior: motionOff ? "instant" : "smooth" });
    window.history.pushState(window.history.state, "", href);
    target.focus({ preventScroll: true });
  }

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((entry) => entry.isIntersecting);
        if (visible.length) setActiveSection(visible[0].target.id);
      },
      { rootMargin: "-30% 0px -45% 0px" },
    );
    sections.forEach(({ id }) => {
      const section = document.getElementById(id);
      if (section) observer.observe(section);
    });
    return () => observer.disconnect();
  }, []);

  // Example questions advance on their own unless motion is off or the reader is hovering or focused on them.
  useEffect(() => {
    if (motionOff || questionsHeld) return;
    const timer = window.setInterval(() => setQuestionIndex((current) => (current + 1) % questions.length), QUESTION_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [motionOff, questionsHeld]);

  useGSAP(
    () => {
      if (motionOff || !root.current) return;

      const marquee = gsap.to(".concept-track", { xPercent: -50, duration: 40, repeat: -1, ease: "none" });
      let marqueeVisible = false;
      const syncAmbient = () => {
        marquee.paused(document.hidden || !marqueeVisible);
      };
      const marqueeTrigger = ScrollTrigger.create({ trigger: ".concept-marquee", start: "top bottom", end: "bottom top", onToggle: (self) => { marqueeVisible = self.isActive; syncAmbient(); } });
      marqueeVisible = marqueeTrigger.isActive;
      document.addEventListener("visibilitychange", syncAmbient);
      syncAmbient();

      if (!entrancePlayed.current) {
        gsap.from("[data-entrance]", { y: 22, opacity: 0, duration: 1.1, stagger: 0.12, ease: "power2.out" });
        entrancePlayed.current = true;
      }

      // Headlines rise out of a mask, line by line.
      gsap.utils.toArray<HTMLElement>(".reveal-lines", root.current).forEach((heading) => {
        gsap.from(heading.querySelectorAll(".reveal-line > span"), {
          yPercent: 135, duration: 1.1, stagger: 0.12, ease: "power4.out",
          scrollTrigger: { trigger: heading, start: "top 85%", once: true },
        });
      });

      // Catalog rows rise in one after another as the catalog enters.
      gsap.from(".catalog-item", {
        y: 26, opacity: 0, duration: 0.9, stagger: 0.08, ease: "power3.out",
        scrollTrigger: { trigger: ".catalog-grid", start: "top 85%", once: true },
      });

      // The descent curve draws as the reader scrolls; each step lights when the curve reaches it.
      gsap.fromTo(".story-curve path", { strokeDashoffset: 1 }, {
        strokeDashoffset: 0, ease: "none",
        scrollTrigger: { trigger: ".story-path", start: "top 80%", end: "bottom 60%", scrub: 0.8 },
      });
      gsap.utils.toArray<HTMLElement>(".story-step", root.current).forEach((step, index) => {
        ScrollTrigger.create({ trigger: ".story-path", start: `top+=${index * 22}% 72%`, toggleClass: { targets: step, className: "is-lit" } });
      });

      return () => document.removeEventListener("visibilitychange", syncAmbient);
    },
    { scope: root, dependencies: [motionOff], revertOnUpdate: true },
  );

  return (
    <div ref={root} className="landing" data-motion={motionOff ? "off" : "on"}>
      <a onClick={navigateToSection} className="skip-link" href="#main-content">Skip to content</a>
      <nav className="section-nav" aria-label="Page sections">
        {sections.map(({ id, label }) => (
          <a onClick={navigateToSection} key={id} href={`#${id}`} aria-label={label} aria-current={activeSection === id ? "location" : undefined}>
            <span className="section-dot" />
            <span className="section-tooltip">{label}</span>
          </a>
        ))}
      </nav>

      <main id="main-content" tabIndex={-1}>
        <section ref={heroTrack} tabIndex={-1} id="home" className="hero hero--helix" aria-labelledby="hero-title">
          <div className="hero-stage">
            <DescentOrbScene paused={motionOff} />
            <PaperHelixScene track={heroTrack} paused={motionOff} />
            <header className="site-header">
              <Link className="wordmark" href="/" aria-label="Research Paper Tutor home">
                <BookMark />
                <span>research<br /><strong>paper tutor</strong></span>
              </Link>
              <nav className="header-nav" aria-label="Main navigation">
                <a onClick={navigateToSection} href="#approach">The approach</a>
                <AuthNav />
                <Link className="nav-link" href="/dashboard">Begin your journey <Arrow /></Link>
              </nav>
            </header>
            <div className="hero-copy">
              <h1 id="hero-title" data-entrance>Knowledge,<br /><span>unbound.</span></h1>
              <p className="hero-description" data-entrance>Read any arXiv paper section by section, with questions and feedback.</p>
              <div className="hero-actions" data-entrance>
                <Link className="button button--light" href="/dashboard">Start with an arXiv paper <Arrow /></Link>
                <a onClick={navigateToSection} className="button button--outline" href="#catalog">How it works <Arrow /></a>
              </div>
            </div>
            <div className="hero-bottom">
              <span>
                Figures from <a href={PAPER_HELIX_ATTRIBUTION.url} target="_blank" rel="noopener noreferrer">{PAPER_HELIX_ATTRIBUTION.authors.split(",")[0]} et al., {PAPER_HELIX_ATTRIBUTION.venue}</a>
                {" · "}<a href={PAPER_HELIX_ATTRIBUTION.licenseUrl} target="_blank" rel="noopener noreferrer">{PAPER_HELIX_ATTRIBUTION.license}</a>
              </span>
              <a onClick={navigateToSection} href="#door" className="scroll-link">Scroll <Arrow direction="down" /></a>
            </div>
          </div>
        </section>

        <section ref={doorTrack} tabIndex={-1} id="door" className="door" aria-label="Scroll to open the door">
          <div className="door-stage">
            <DotDoor track={doorTrack} paused={motionOff} />
            <p className="door-hint" aria-hidden="true">Scroll to open <Arrow direction="down" /></p>
          </div>
        </section>

        <section tabIndex={-1} id="catalog" className="catalog" aria-labelledby="catalog-title">
          <div className="catalog-floor" aria-hidden="true" />
          <div className="catalog-inner section-shell">
            <h2 id="catalog-title" className="catalog-title reveal-lines">
              <span className="reveal-line"><span>Your foot</span></span>
              <span className="reveal-line reveal-line--soft"><span>in the door.</span></span>
            </h2>
            <p className="catalog-lede">Research papers stop being locked rooms.</p>
            <ol className="catalog-grid">
              {catalog.map((item, index) => (
                <li key={item.title} className="catalog-item">
                  <span className="catalog-orb" aria-hidden="true" />
                  <h3><span className="catalog-index" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>{item.title}</h3>
                  <p>{item.detail}</p>
                </li>
              ))}
            </ol>
            <div className="hero-actions catalog-actions">
              <Link className="button button--light" href="/dashboard">Start with an arXiv paper <Arrow /></Link>
              <a onClick={navigateToSection} className="button button--outline" href="#approach">See the approach <Arrow /></a>
            </div>
          </div>
        </section>

        <section tabIndex={-1} id="approach" className="story section-shell" aria-labelledby="approach-title">
          <h2 id="approach-title" className="story-title reveal-lines">
            <span className="reveal-line"><span>Less rereading.</span></span>
            <span className="reveal-line reveal-line--soft"><span>More realizing.</span></span>
          </h2>
          <div className="story-path">
            <svg className="story-curve" viewBox="0 0 1200 220" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id="story-gradient" x1="0" x2="1" y1="0" y2="0">
                  <stop offset="0" stopColor="#ff5fa8" /><stop offset="0.45" stopColor="#7a6cff" /><stop offset="0.75" stopColor="#3fd1ff" /><stop offset="1" stopColor="#ffb36b" />
                </linearGradient>
              </defs>
              <path pathLength={1} d="M10 30 C 180 30, 260 150, 420 160 S 700 70, 820 120 S 1040 210, 1190 196" />
            </svg>
            <ol className="story-steps">
              {steps.map((step, index) => (
                <li key={step.title} className="story-step" style={{ "--y": `${STEP_DEPTH[index]}px` } as CSSProperties}>
                  <span className="story-node" aria-hidden="true" />
                  <h3><span className="story-index" aria-hidden="true">0{index + 1}</span>{step.title}</h3>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <div className="concept-marquee" aria-label="Read. Question. Connect. Understand.">
          <div className="concept-track" aria-hidden="true">
            {[0, 1].map((copy) => <div key={copy}>{["Read with curiosity", "Question the assumption", "Connect the ideas", "Make it yours"].map((text) => <span key={text}>{text}</span>)}</div>)}
          </div>
        </div>

        <section tabIndex={-1} id="perspective" className="questions section-shell" aria-labelledby="perspective-title">
          <h2 id="perspective-title" className="questions-kicker">Go beyond “got it.”</h2>
          <div
            className="question-stage"
            onMouseEnter={() => setQuestionsHeld(true)}
            onMouseLeave={() => setQuestionsHeld(false)}
            onFocus={() => setQuestionsHeld(true)}
            onBlur={() => setQuestionsHeld(false)}
          >
            <div aria-live="polite" aria-atomic="true">
              <p className="question-category" key={`c-${questionIndex}`}>{question.category}</p>
              <p className="question-line" key={`q-${questionIndex}`}><Words text={question.question} /></p>
            </div>
            <div className="question-dots" role="group" aria-label="Example questions">
              {questions.map((item, index) => (
                <button key={item.question} type="button" aria-label={`Example question ${index + 1}: ${item.question}`} aria-pressed={index === questionIndex} onClick={() => setQuestionIndex(index)}>
                  <span />
                </button>
              ))}
            </div>
          </div>
        </section>

        <section tabIndex={-1} id="begin" className="finale section-shell" aria-labelledby="begin-title">
          <h2 id="begin-title" className="finale-title reveal-lines">
            <span className="reveal-line"><span>Your next <span className="mini-orb" aria-hidden="true" /> idea</span></span>
            <span className="reveal-line reveal-line--soft"><span>is waiting.</span></span>
          </h2>
          <Link className="button button--light" href="/dashboard">Start with an arXiv paper <Arrow /></Link>
        </section>
      </main>

      <footer className="site-footer section-shell">
        <Link className="wordmark" href="/"><BookMark /><span>research<br /><strong>paper tutor</strong></span></Link>
        <a onClick={navigateToSection} href="#home" className="text-link">Back to top <span>↑</span></a>
      </footer>

      <button
        className="motion-toggle"
        aria-label={reducedMotion ? "Animation disabled by reduced-motion preference" : paused ? "Resume animation" : "Pause animation"}
        aria-pressed={motionOff}
        disabled={reducedMotion}
        onClick={() => setPaused(!paused)}
      >
        <span className={motionOff ? "motion-play" : "motion-pause"} aria-hidden="true" />
        {motionOff ? "Motion off" : "Pause motion"}
      </button>
    </div>
  );
}

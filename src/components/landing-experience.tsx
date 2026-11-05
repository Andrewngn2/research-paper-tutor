"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import Link from "next/link";
import AuthNav from "./auth-nav";
import ResearchScene from "./research-scene";
import uploadStyles from "./paper-upload.module.css";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";

if (typeof window !== "undefined") {
  gsap.registerPlugin(ScrollTrigger, useGSAP);
}

const features = [
  {
    title: "Find your footing.",
    detail: "Meet the ideas behind the paper before you dive into the details. A little context can open a whole new world.",
    caption: "A little perspective",
    visual: "context",
  },
  {
    title: "Follow the idea.",
    detail: "Take it one section at a time. Trace the argument, connect the concepts, and give the difficult parts room to make sense.",
    caption: "A clearer path",
    visual: "reading",
  },
  {
    title: "Make it yours.",
    detail: "Put your understanding into words. Thoughtful questions and useful feedback will help turn reading into lasting insight.",
    caption: "A deeper understanding",
    visual: "insight",
  },
];

const questions = [
  {
    category: "Explore the mechanism",
    question: "What makes this idea work?",
    description: "Look past what happened. Trace the reasoning that connects the method to the result.",
  },
  {
    category: "Examine the boundaries",
    question: "Where might it fall apart?",
    description: "Every idea has its limits. Notice the assumptions, and consider what changes when they no longer hold.",
  },
  {
    category: "Make the connection",
    question: "How would you explain it?",
    description: "Find your own words. Connect the new idea to something you already understand.",
  },
];

const sections = [
  { id: "home", label: "Introduction" },
  { id: "approach", label: "The approach" },
  { id: "perspective", label: "A different perspective" },
  { id: "begin", label: "Your starting point" },
];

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

export default function LandingExperience() {
  const root = useRef<HTMLDivElement>(null);
  const entrancePlayed = useRef(false);
  const [paused, setPaused] = useState(false);
  const [activeFeature, setActiveFeature] = useState(0);
  const [questionIndex, setQuestionIndex] = useState(0);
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

  useGSAP(
    () => {
      if (motionOff || !root.current) return;

      const glow = gsap.to(".hero-glow", {
        scale: 1.15,
        xPercent: 5,
        duration: 9,
        repeat: -1,
        yoyo: true,
        ease: "sine.inOut",
      });
      let heroVisible = true;
      let marqueeVisible = false;
      const marquee = gsap.to(".concept-track", { xPercent: -50, duration: 36, repeat: -1, ease: "none" });
      const syncAmbient = () => {
        glow.paused(document.hidden || !heroVisible);
        marquee.paused(document.hidden || !marqueeVisible);
      };
      const heroTrigger = ScrollTrigger.create({
        trigger: "#home",
        start: "top bottom",
        end: "bottom top",
        onToggle: (self) => {
          heroVisible = self.isActive;
          syncAmbient();
        },
      });
      heroVisible = heroTrigger.isActive;
      const marqueeTrigger = ScrollTrigger.create({
        trigger: ".concept-marquee",
        start: "top bottom",
        end: "bottom top",
        onToggle: (self) => { marqueeVisible = self.isActive; syncAmbient(); },
      });
      marqueeVisible = marqueeTrigger.isActive;
      document.addEventListener("visibilitychange", syncAmbient);
      syncAmbient();

      if (!entrancePlayed.current) {
        gsap.from("[data-entrance]", {
          y: 22,
          opacity: 0,
          duration: 1.1,
          stagger: 0.12,
          ease: "power2.out",
        });

        gsap.utils.toArray<HTMLElement>("[data-reveal]", root.current).forEach((element) => {
          gsap.from(element, {
            y: 32,
            opacity: 0,
            duration: 0.85,
            ease: "power2.out",
            scrollTrigger: { trigger: element, start: "top 90%", once: true },
          });
        });
        entrancePlayed.current = true;
      }

      gsap.timeline({
        scrollTrigger: { trigger: "#perspective", start: "top bottom", end: "bottom top", scrub: 1 },
      })
        .fromTo(".perspective-symbol", { scale: 0.8, rotation: -8, opacity: 0.3 }, { scale: 1, rotation: 0, opacity: 1, duration: 0.5, ease: "none" })
        .to(".perspective-symbol", { scale: 1.08, rotation: 5, opacity: 0.2, duration: 0.5, ease: "none" });

      gsap.fromTo(".thought-word", { opacity: 0.2 }, {
        opacity: 1, stagger: 0.12, ease: "none",
        scrollTrigger: { trigger: ".perspective-intro", start: "top 85%", end: "top 40%", scrub: 1 },
      });

      const media = gsap.matchMedia();
      media.add("(min-width: 1000px)", () => {
        ScrollTrigger.create({
          trigger: ".perspective",
          start: "top 24%",
          end: "bottom 76%",
          pin: ".perspective-intro",
          pinSpacing: false,
        });
      });

      return () => {
        media.revert();
        document.removeEventListener("visibilitychange", syncAmbient);
      };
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
        <section tabIndex={-1} id="home" className="hero" aria-labelledby="hero-title">
          <div className="hero-glow" aria-hidden="true" />
          <div className="hero-grain" aria-hidden="true" />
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
            <p className="hero-preface" data-entrance>A little guidance. A world of understanding.</p>
            <h1 id="hero-title" data-entrance>Knowledge,<br /><span>unbound.</span></h1>
            <p className="hero-description" data-entrance>
              Big ideas don’t have to feel out of reach.{" "}<br className="desktop-break" />
              Paste an arXiv paper and work through it section by section, with a guide, questions drawn from the paper, and feedback on your answers.
            </p>
            <div className="hero-actions" data-entrance>
              <Link className="button button--light" href="/dashboard">Start with an arXiv paper <Arrow /></Link>
              <a onClick={navigateToSection} className="button button--outline" href="#approach">Discover the approach <Arrow /></a>
            </div>
          </div>

          <div className="hero-art" aria-hidden="true">
            <ResearchScene paused={motionOff} />
          </div>

          <div className="hero-bottom">
            <span>Gradient descent, in motion.<em>θₜ₊₁ = θₜ − η∇L(θₜ)</em></span>
            <a onClick={navigateToSection} href="#approach" className="scroll-link">There’s more to the story <Arrow direction="down" /></a>
          </div>

        </section>

        <section tabIndex={-1} id="approach" className="approach section-shell" aria-labelledby="approach-title">
          <div className="section-heading" data-reveal>
            <h2 id="approach-title">Less rereading.<br /><span>More realizing.</span></h2>
            <p>A reading experience in the making.<br />Designed to help ideas click, not just pages turn.</p>
          </div>
          <div className="feature-grid" data-active={activeFeature}>
            {features.map((feature, index) => (
              <article key={feature.visual} className={`feature-panel feature-panel--${feature.visual}`} data-active={activeFeature === index}>
                <div className="feature-art" aria-hidden="true">
                  <span className="feature-symbol">{["∑", "∫", "∞"][index]}</span>
                  <div className="feature-orbit" />
                </div>
                <div className="feature-copy">
                  <p className="feature-caption">{feature.caption}</p>
                  <h3>
                    <button
                      onClick={() => setActiveFeature(index)}
                      aria-expanded={activeFeature === index}
                      aria-controls={`feature-detail-${index}`}
                    >
                      {feature.title}<span aria-hidden="true">{activeFeature === index ? "−" : "+"}</span>
                    </button>
                  </h3>
                  <p id={`feature-detail-${index}`} className="feature-detail" hidden={activeFeature !== index}>{feature.detail}</p>
                </div>
              </article>
            ))}
          </div>
          <div className="concept-marquee" aria-label="Read. Question. Connect. Understand.">
            <div className="concept-track" aria-hidden="true">
              {[0, 1].map((copy) => <div key={copy}>{["Read with curiosity", "Question the assumption", "Connect the ideas", "Make it yours"].map((text) => <span key={text}>{text}</span>)}</div>)}
            </div>
          </div>
        </section>

        <section tabIndex={-1} id="perspective" className="perspective section-shell" aria-labelledby="perspective-title">
          <div className="perspective-intro">
            <p className="small-intro">Understanding starts with a better question.</p>
            <h2 id="perspective-title">Go beyond<br /><span>“got it.”</span></h2>
            <p>{"The best part of a paper isn’t finishing it. It’s finding a new way to think.".split(" ").map((word, index) => <span className="thought-word" key={index}>{word} </span>)}</p>
          </div>
          <div className="perspective-right">
            <div className="perspective-symbol" aria-hidden="true">∂</div>
            <div className="question-card">
              <span className="question-caption">A glimpse of the questions ahead</span>
              <div className="question-content" aria-live="polite" aria-atomic="true">
                <p className="question-category">{question.category}</p>
                <h3>{question.question}</h3>
                <p className="question-description">{question.description}</p>
              </div>
              <div className="question-controls">
                <span className="question-counter">{questionIndex + 1}<span> / {questions.length}</span></span>
                <div>
                  <button aria-label="Previous example question" onClick={() => setQuestionIndex((questionIndex + questions.length - 1) % questions.length)}><Arrow direction="left" /></button>
                  <button aria-label="Next example question" onClick={() => setQuestionIndex((questionIndex + 1) % questions.length)}><Arrow /></button>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section tabIndex={-1} id="begin" className="begin" aria-labelledby="begin-title">
          <div className="begin-glow" aria-hidden="true" />
          <div className="begin-content" data-reveal>
            <p>Every great idea starts with curiosity.</p>
            <h2 id="begin-title">Your next <span className="inline-equation" aria-hidden="true"><svg viewBox="0 0 80 40"><ellipse cx="40" cy="20" rx="32" ry="14" /><ellipse cx="40" cy="20" rx="23" ry="10" /><ellipse cx="40" cy="20" rx="13" ry="6" /><path d="M13 9 22 15 31 18 40 20" /><circle cx="22" cy="15" r="2" fill="currentColor" /></svg></span> idea<br />is waiting.</h2>
            <p className="begin-description">Bring a paper. Follow a thought. See where it takes you.</p>
            <div className={uploadStyles.upload}>
              <div className={uploadStyles.selectionRow}>
                <svg className={uploadStyles.paperIcon} viewBox="0 0 32 40" aria-hidden="true">
                  <path d="M6 2h13l7 7v29H6zM19 2v7h7M11 17h10M11 23h10M11 29h7" />
                </svg>
                <div className={uploadStyles.selection}>
                  <p className={uploadStyles.filename}>Make room for your next paper.</p>
                  <p className={uploadStyles.metadata}>Paste an arXiv link or ID, or upload a PDF.</p>
                </div>
                <div className={uploadStyles.control}>
                  <Link className={uploadStyles.chooseButton} href="/dashboard">
                    Open your workspace
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15M13 5l7 7-7 7" /></svg>
                  </Link>
                </div>
              </div>
              <p className={uploadStyles.description}>Log in or create an account, then add your paper in the reading workspace.</p>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer section-shell">
        <Link className="wordmark" href="/"><BookMark /><span>research<br /><strong>paper tutor</strong></span></Link>
        <p>One paper. A whole new perspective.</p>
        <a onClick={navigateToSection} href="#home" className="text-link">Back to the beginning <span>↑</span></a>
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

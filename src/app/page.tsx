import type { Metadata } from "next";
import LandingExperience from "../components/landing-experience";
import "./landing.css";
import { newsreader } from "./fonts/newsreader";
import { plexMono } from "./fonts/plex-mono";
import { buildStructuredData } from "../lib/site";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

/** JSON-LD is inert data; escaping "<" keeps the string from closing the script element early. */
const structuredData = JSON.stringify(buildStructuredData()).replace(/</g, "\\u003c");

export default function Home() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: structuredData }} />
      {/* The landing page sets Newsreader and Plex Mono; display: contents keeps the layout as it was (T0116). */}
      <div className={`${newsreader.variable} ${plexMono.variable}`} style={{ display: "contents" }}><LandingExperience /></div>
    </>
  );
}

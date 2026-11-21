import type { Metadata } from "next";
import LandingExperience from "../components/landing-experience";
import "./landing.css";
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
      <LandingExperience />
    </>
  );
}

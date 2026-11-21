import Link from "next/link";
import { CONTENT_PAGES } from "../lib/site";

/** Footer links to every public guide plus the data notice, so visitors and crawlers can reach them from any public page. */
export default function GuideLinks() {
  return (
    <nav className="footer-nav" aria-label="Guides">
      {CONTENT_PAGES.map((page) => (
        <Link key={page.path} href={page.path}>{page.linkLabel}</Link>
      ))}
      <Link href="/data-handling">Data handling</Link>
    </nav>
  );
}

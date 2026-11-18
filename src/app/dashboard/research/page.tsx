import type { Metadata } from "next";
import ResearchHome from "../../../components/research/research-home";

export const metadata: Metadata = {
  title: "Research | HUGRPT",
  description: "Add an arXiv paper, read the PDF and ask questions answered with citations.",
};

export default function ResearchPage() {
  return <ResearchHome />;
}

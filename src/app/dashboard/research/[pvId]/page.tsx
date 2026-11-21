import type { Metadata } from "next";
import { notFound } from "next/navigation";
import ResearchWorkspace from "../../../../components/research/research-workspace";
import { UuidSchema } from "../../../../lib/research/contracts";

export const metadata: Metadata = {
  title: "Research paper | HUGRPT",
  description: "Read the paper and ask questions answered with citations to the PDF.",
};

export default async function ResearchPaperPage({ params }: { params: Promise<{ pvId: string }> }) {
  const { pvId } = await params;
  if (!UuidSchema.safeParse(pvId).success) notFound();
  return <ResearchWorkspace key={pvId} paperVersionId={pvId} />;
}

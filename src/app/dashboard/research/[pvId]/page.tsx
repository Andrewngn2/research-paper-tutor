import type { Metadata } from "next";
import { notFound } from "next/navigation";
import ResearchWorkspace from "../../../../components/research/research-workspace";
import { UuidSchema } from "../../../../lib/research/contracts";

export const metadata: Metadata = {
  title: "Research paper | HUGRPT",
  description: "Read the paper and ask questions answered with citations to the PDF.",
};

export default async function ResearchPaperPage({ params, searchParams }: { params: Promise<{ pvId: string }>; searchParams: Promise<{ conversation?: string | string[] }> }) {
  const { pvId } = await params;
  if (!UuidSchema.safeParse(pvId).success) notFound();
  const { conversation } = await searchParams;
  const requested = typeof conversation === "string" && UuidSchema.safeParse(conversation).success ? conversation : null;
  // Keyed on the paper only: a sidebar link to another chat of this paper switches the chat, not the PDF or paper details.
  return <ResearchWorkspace key={pvId} paperVersionId={pvId} initialConversationId={requested} />;
}

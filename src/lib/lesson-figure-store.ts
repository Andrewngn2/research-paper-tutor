import "server-only";
import { z } from "zod";
import { createSupabaseAdminClient } from "./supabase-admin";
import type { FigureStore, StoredFigureImage } from "./lesson-figure-fetch";
import type { ArxivFigure } from "./lesson-figures";

/** Stored figures are re-validated, so a malformed row is treated as absent and the paper is fetched again. */
const ArxivFiguresSchema = z.array(z.object({
  figureId: z.string().min(1).max(200),
  label: z.string(),
  caption: z.string(),
  images: z.array(z.object({ src: z.string(), width: z.number().nullable(), height: z.number().nullable() })),
  sectionTitle: z.string(),
  sectionOccurrence: z.number().int(),
}).strict());
const ImageRowSchema = z.object({
  figure_id: z.string(), mime_type: z.enum(["image/png", "image/jpeg", "image/webp"]), base64: z.string(), byte_length: z.number().int().positive(),
});

/** The Supabase-backed figure store (T0129): `lesson_figure_papers` and `lesson_figure_images`, service role only. */
export function createLessonFigureStore(): FigureStore {
  const client = createSupabaseAdminClient();
  return {
    async loadFigures(versionedId: string): Promise<ArxivFigure[] | null> {
      const { data, error } = await client.from("lesson_figure_papers").select("figures").eq("versioned_id", versionedId).maybeSingle();
      if (error) throw error;
      const parsed = ArxivFiguresSchema.safeParse(data?.figures);
      return data && parsed.success ? parsed.data : null;
    },
    async saveFigures(versionedId: string, figures: readonly ArxivFigure[]): Promise<void> {
      // Two lessons fetching at once both insert; the first wins and the second changes nothing.
      const { error } = await client.from("lesson_figure_papers").upsert({ versioned_id: versionedId, figures }, { onConflict: "versioned_id", ignoreDuplicates: true });
      if (error) throw error;
    },
    async loadImages(versionedId: string, figureIds: readonly string[]): Promise<StoredFigureImage[]> {
      const { data, error } = await client.from("lesson_figure_images").select("figure_id,mime_type,base64,byte_length")
        .eq("versioned_id", versionedId).in("figure_id", [...figureIds]);
      if (error) throw error;
      return (data ?? []).flatMap((row: unknown) => {
        const parsed = ImageRowSchema.safeParse(row);
        return parsed.success ? [{ figureId: parsed.data.figure_id, mimeType: parsed.data.mime_type, base64: parsed.data.base64, bytes: parsed.data.byte_length }] : [];
      });
    },
    async saveImage(versionedId: string, image: StoredFigureImage): Promise<void> {
      const { error } = await client.from("lesson_figure_images").upsert({
        versioned_id: versionedId, figure_id: image.figureId, mime_type: image.mimeType, base64: image.base64, byte_length: image.bytes,
      }, { onConflict: "versioned_id,figure_id", ignoreDuplicates: true });
      if (error) throw error;
    },
  };
}

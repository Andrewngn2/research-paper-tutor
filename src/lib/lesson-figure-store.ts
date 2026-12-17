import "server-only";
import { z } from "zod";
import { asJson, getDb } from "./db";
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

/** The database-backed figure store (T0129): `lesson_figure_papers` and `lesson_figure_images`. */
export function createLessonFigureStore(): FigureStore {
  const db = getDb();
  return {
    async loadFigures(versionedId: string): Promise<ArxivFigure[] | null> {
      const { data, error } = await db.rows("select figures from public.lesson_figure_papers where versioned_id = $1", [versionedId]);
      if (error) throw error;
      const row = data[0] as { figures?: unknown } | undefined;
      const parsed = ArxivFiguresSchema.safeParse(row?.figures);
      return row && parsed.success ? parsed.data : null;
    },
    async saveFigures(versionedId: string, figures: readonly ArxivFigure[]): Promise<void> {
      // Two lessons fetching at once both insert; the first wins and the second changes nothing.
      const { error } = await db.execute(
        "insert into public.lesson_figure_papers (versioned_id, figures) values ($1, $2::jsonb) on conflict (versioned_id) do nothing",
        [versionedId, asJson(figures)],
      );
      if (error) throw error;
    },
    async loadImages(versionedId: string, figureIds: readonly string[]): Promise<StoredFigureImage[]> {
      const { data, error } = await db.rows(
        "select figure_id, mime_type, base64, byte_length from public.lesson_figure_images where versioned_id = $1 and figure_id = any ($2::text[])",
        [versionedId, [...figureIds]],
      );
      if (error) throw error;
      return data.flatMap((row: unknown) => {
        const parsed = ImageRowSchema.safeParse(row);
        return parsed.success ? [{ figureId: parsed.data.figure_id, mimeType: parsed.data.mime_type, base64: parsed.data.base64, bytes: parsed.data.byte_length }] : [];
      });
    },
    async saveImage(versionedId: string, image: StoredFigureImage): Promise<void> {
      const { error } = await db.execute(
        `insert into public.lesson_figure_images (versioned_id, figure_id, mime_type, base64, byte_length)
         values ($1, $2, $3, $4, $5) on conflict (versioned_id, figure_id) do nothing`,
        [versionedId, image.figureId, image.mimeType, image.base64, image.bytes],
      );
      if (error) throw error;
    },
  };
}

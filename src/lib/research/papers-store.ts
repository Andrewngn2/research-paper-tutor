/**
 * Shared paper identity and each account's private research library (T0042; plan §5.2, §8.6, §9.1, §9.3–9.5).
 *
 * Server-only: every function takes the service-role client from `createSupabaseAdminClient()` and an account ID
 * the route has already verified. The client is a parameter (as in `paper-deletion.ts`) so tests can pass a fake.
 * The race-safe and owner-filtered logic lives in the SQL functions of migration
 * `20261117120000_research_paper_tables.sql`; this module validates inputs and maps rows to contract types.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { WorkspaceError } from "../paper-workspaces-http.ts";
import {
  ArxivIdSchema, ArxivVersionSchema, PaperVersionStatusSchema, PaperVersionSummarySchema, UuidSchema,
  type PaperVersionSummary,
} from "./contracts.ts";

export const LIBRARY_PAGE_SIZE = 20;
/** Far above the papers one question can compare; keeps the authorization query and its array bounded. */
export const MAX_SCOPE_VERSIONS = 50;
/** Matches the `metadata` size check in the migration. */
const MAX_METADATA_BYTES = 1_000_000;

/** What ingestion knows about an arXiv version when it first stores it (§5.2). The first stored copy wins. */
export const PaperVersionInputSchema = z.strictObject({
  arxivId: ArxivIdSchema,
  version: ArxivVersionSchema.max(2_147_483_647),
  title: z.string().trim().min(1).max(1000),
  authors: z.array(z.string().trim().min(1).max(500)).max(5000),
  abstract: z.string().max(20_000),
  categories: z.array(z.string().min(1).max(100)).max(100).default([]),
  licenseUrl: z.url({ protocol: /^https?$/ }).max(500).nullable().default(null),
  submittedAt: z.iso.datetime({ offset: true }).nullable().default(null),
  metadata: z.record(z.string(), z.unknown())
    .refine((value) => new TextEncoder().encode(JSON.stringify(value)).byteLength <= MAX_METADATA_BYTES, "Metadata is too large.")
    .default({}),
});
export type PaperVersionInput = z.input<typeof PaperVersionInputSchema>;

/** A stored version as the summary routes return, plus its paper ID for later writes. */
export type StoredPaperVersion = { paperId: string; summary: PaperVersionSummary; created: boolean };

export type LibraryEntry = {
  paper: PaperVersionSummary;
  addedAt: string;
  lastOpenedAt: string | null;
  /** The linked learning-flow workspace (`paper_workspaces.id`), when one is linked. */
  workspaceId: string | null;
};
export type LibraryPage = { items: LibraryEntry[]; nextCursor: string | null };

export type LibraryItemAdded = { paperVersionId: string; addedAt: string; created: boolean };

export type AuthorizedPaperVersion = { paperVersionId: string; activeIndexVersionId: string | null };

const timestampSchema = z.string().min(1);
const versionColumns = z.object({
  arxiv_id: z.string(), version: z.number(), title: z.string(), status: z.string(),
  has_pdf: z.boolean(), active_index_version_id: z.string().nullable(),
});
type VersionColumns = z.infer<typeof versionColumns>;
const versionRow = versionColumns.extend({ id: z.string(), paper_id: z.string(), created: z.boolean() });
const libraryRow = versionColumns.extend({
  paper_version_id: z.string(), added_at: timestampSchema, last_opened_at: timestampSchema.nullable(), workspace_id: z.string().nullable(),
});
const addedRow = z.object({ paper_version_id: z.string(), added_at: timestampSchema, created: z.boolean() });
const scopeRow = z.object({ paper_version_id: z.string(), active_index_version_id: z.string().nullable() });

const versionNotFound = () => new WorkspaceError("PAPER_VERSION_NOT_FOUND", "This paper could not be found.", 404);

/**
 * §10.2: readable means a PDF is stored; askable means an active index version is set. A version is reported
 * askable only when it is also readable, so an inconsistent row degrades to "not askable" instead of failing.
 */
export function paperVersionSummaryFromRow(id: string, row: VersionColumns): PaperVersionSummary {
  return PaperVersionSummarySchema.parse({
    id, arxivId: row.arxiv_id, version: row.version, title: row.title, status: PaperVersionStatusSchema.parse(row.status),
    readable: row.has_pdf, askable: row.has_pdf && row.active_index_version_id !== null,
  });
}

export function libraryEntryFromRow(value: unknown): LibraryEntry {
  const row = libraryRow.parse(value);
  return {
    paper: paperVersionSummaryFromRow(row.paper_version_id, row),
    addedAt: row.added_at, lastOpenedAt: row.last_opened_at, workspaceId: row.workspace_id,
  };
}

/**
 * The cursor is the last item's database timestamp text and version ID. The timestamp is passed back verbatim,
 * because a JavaScript Date would drop PostgreSQL's microseconds and break the keyset comparison.
 */
export function encodeLibraryCursor(entry: Pick<LibraryEntry, "addedAt"> & { paper: Pick<PaperVersionSummary, "id"> }): string {
  return Buffer.from(JSON.stringify([entry.addedAt, entry.paper.id]), "utf8").toString("base64url");
}

const cursorSchema = z.tuple([z.iso.datetime({ offset: true }), UuidSchema]);

export function decodeLibraryCursor(cursor: string): { addedAt: string; paperVersionId: string } {
  const invalid = () => new WorkspaceError("INVALID_CURSOR", "Reload the library and try again.", 400);
  if (cursor.length > 200 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw invalid();
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw invalid();
  }
  const parsed = cursorSchema.safeParse(decoded);
  if (!parsed.success) throw invalid();
  return { addedAt: parsed.data[0], paperVersionId: parsed.data[1] };
}

/**
 * Keeps only requested IDs that the database authorized, once each and in request order. The SQL function
 * already filters by account; this also drops anything the response contains that was never requested.
 */
export function filterAuthorizedVersions(requested: readonly string[], rows: readonly AuthorizedPaperVersion[]): AuthorizedPaperVersion[] {
  const byId = new Map(rows.map((row) => [row.paperVersionId, row]));
  const seen = new Set<string>();
  const result: AuthorizedPaperVersion[] = [];
  for (const id of requested) {
    const row = byId.get(id);
    if (!row || seen.has(id)) continue;
    seen.add(id);
    result.push(row);
  }
  return result;
}

/** Returns the paper's ID for an arXiv ID (without version), creating the shared row on first use. */
export async function upsertPaper(client: SupabaseClient, arxivId: string): Promise<string> {
  const parsed = ArxivIdSchema.safeParse(arxivId);
  if (!parsed.success) throw new WorkspaceError("INVALID_ARXIV_ID", "Enter an arXiv identifier such as 2401.12345.", 400);
  const { data, error } = await client.rpc("get_or_create_paper", { p_arxiv_id: parsed.data });
  if (error) throw error;
  return UuidSchema.parse(data);
}

/**
 * Returns the stored version, creating the paper and version on first use. Concurrent calls for the same version
 * converge on one row, and an existing version is returned unchanged (its metadata is immutable).
 */
export async function upsertPaperVersion(client: SupabaseClient, input: unknown): Promise<StoredPaperVersion> {
  const parsed = PaperVersionInputSchema.safeParse(input);
  if (!parsed.success) throw new WorkspaceError("INVALID_PAPER_VERSION", "The paper's arXiv metadata could not be stored.", 400);
  const value = parsed.data;
  const { data, error } = await client.rpc("get_or_create_paper_version", {
    p_arxiv_id: value.arxivId, p_version: value.version, p_title: value.title, p_authors: value.authors,
    p_abstract: value.abstract, p_categories: value.categories, p_license_url: value.licenseUrl,
    p_submitted_at: value.submittedAt, p_metadata: value.metadata,
  });
  if (error) throw error;
  const rows = z.array(versionRow).length(1).parse(data);
  const row = rows[0];
  return { paperId: UuidSchema.parse(row.paper_id), summary: paperVersionSummaryFromRow(row.id, row), created: row.created };
}

/** Adds a stored version to the account's library. Adding it again is not an error (`created` is false). */
export async function addLibraryItem(client: SupabaseClient, userId: string, paperVersionId: string): Promise<LibraryItemAdded> {
  if (!UuidSchema.safeParse(userId).success || !UuidSchema.safeParse(paperVersionId).success) throw versionNotFound();
  const { data, error } = await client.rpc("add_library_item", { p_user_id: userId, p_paper_version_id: paperVersionId });
  if (error) throw error;
  const row = z.array(addedRow).max(1).parse(data)[0];
  if (!row || row.paper_version_id !== paperVersionId) throw versionNotFound();
  return { paperVersionId: row.paper_version_id, addedAt: row.added_at, created: row.created };
}

/** Whether the account's library already has this version: one primary-key read, no write (T0131). */
export async function hasLibraryItem(client: SupabaseClient, userId: string, paperVersionId: string): Promise<boolean> {
  if (!UuidSchema.safeParse(userId).success || !UuidSchema.safeParse(paperVersionId).success) return false;
  const { data, error } = await client.from("library_items").select("paper_version_id").eq("user_id", userId).eq("paper_version_id", paperVersionId).limit(1);
  if (error) throw error;
  return Array.isArray(data) && data.length === 1;
}

/** One newest-first page of the account's library. `cursor` is the previous page's `nextCursor`. */
export async function listLibrary(client: SupabaseClient, userId: string, cursor: string | null): Promise<LibraryPage> {
  const after = cursor === null ? null : decodeLibraryCursor(cursor);
  if (!UuidSchema.safeParse(userId).success) return { items: [], nextCursor: null };
  const { data, error } = await client.rpc("list_library", {
    p_user_id: userId, p_limit: LIBRARY_PAGE_SIZE + 1,
    p_before_added_at: after?.addedAt ?? null, p_before_paper_version_id: after?.paperVersionId ?? null,
  });
  if (error) throw error;
  const rows = z.array(z.unknown()).max(LIBRARY_PAGE_SIZE + 1).parse(data).map(libraryEntryFromRow);
  const items = rows.slice(0, LIBRARY_PAGE_SIZE);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > LIBRARY_PAGE_SIZE && last ? encodeLibraryCursor(last) : null };
}

/**
 * §8.6: returns the requested versions that are in the caller's library, with their active index versions, once
 * each in request order. Anything else (malformed, missing, or only in another account's library) is absent.
 * Retrieval must take its index versions only from this result.
 */
export async function authorizePaperScope(client: SupabaseClient, userId: string, paperVersionIds: readonly string[]): Promise<AuthorizedPaperVersion[]> {
  const requested = [...new Set(paperVersionIds.filter((id) => UuidSchema.safeParse(id).success))];
  if (requested.length > MAX_SCOPE_VERSIONS) throw new WorkspaceError("TOO_MANY_PAPERS", "Choose fewer papers and try again.", 400);
  if (requested.length === 0 || !UuidSchema.safeParse(userId).success) return [];
  const { data, error } = await client.rpc("authorize_paper_scope", { p_user_id: userId, p_paper_version_ids: requested });
  if (error) throw error;
  const rows = z.array(scopeRow).parse(data).map((row) => ({ paperVersionId: row.paper_version_id, activeIndexVersionId: row.active_index_version_id }));
  return filterAuthorizedVersions(requested, rows);
}

/**
 * Like {@link authorizePaperScope}, but any requested version outside the caller's library is a 404, not a 403, so
 * a caller cannot probe whether another account's version exists (§8.6).
 */
export async function requirePaperScope(client: SupabaseClient, userId: string, paperVersionIds: readonly string[]): Promise<AuthorizedPaperVersion[]> {
  const authorized = await authorizePaperScope(client, userId, paperVersionIds);
  const wanted = new Set(paperVersionIds);
  if (wanted.size === 0 || authorized.length !== wanted.size) throw versionNotFound();
  return authorized;
}

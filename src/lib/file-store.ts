/**
 * Files on the local disk (T0139, introduced with T0137): the place uploaded PDFs and fetched paper sources live in a
 * local install, replacing Supabase Storage buckets. A key is `<area>/<path>`, for example
 * `paper-sources/sha256/ab/ab12….pdf`; it maps to `<DATA_DIR>/files/<key>`. Keys are checked so none can point outside
 * that folder. Writes are atomic: a file appears complete or not at all.
 */
import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rm, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

export type PutOptions = {
  /** Replace an existing file (default false: an existing key throws {@link FileExistsError}). */
  overwrite?: boolean;
  /** Refuse larger content with {@link FileTooLargeError}. */
  maxBytes?: number;
};

export interface FileStore {
  put(key: string, bytes: Uint8Array, options?: PutOptions): Promise<void>;
  /** The file's bytes, or null when there is no such file. */
  get(key: string): Promise<Uint8Array | null>;
  exists(key: string): Promise<boolean>;
  /** Removes each key that exists; missing keys are ignored. */
  remove(keys: readonly string[]): Promise<void>;
}

export class FileKeyError extends Error {
  constructor(key: string) {
    super(`Invalid file key: ${JSON.stringify(key)}`);
    this.name = "FileKeyError";
  }
}

export class FileExistsError extends Error {
  readonly key: string;
  constructor(key: string) {
    super(`A file already exists at ${key}.`);
    this.name = "FileExistsError";
    this.key = key;
  }
}

export class FileTooLargeError extends Error {
  constructor(size: number, maxBytes: number) {
    super(`The file is ${size} bytes; the limit is ${maxBytes}.`);
    this.name = "FileTooLargeError";
  }
}

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Splits and checks a key: plain segments only, so no `..`, no absolute path, no hidden files, no backslashes. */
export function checkFileKey(key: string): string[] {
  const segments = key.split("/");
  if (key.length === 0 || key.length > 512 || segments.length < 2 || !segments.every((segment) => SEGMENT.test(segment) && segment.length <= 200)) {
    throw new FileKeyError(key);
  }
  return segments;
}

const isMissing = (error: unknown) => typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT";

/** A {@link FileStore} rooted at `root` (created on first write). */
export function createFileStore(root: string): FileStore {
  const base = resolve(root);
  const pathOf = (key: string) => {
    const path = resolve(base, ...checkFileKey(key));
    if (!path.startsWith(base + sep)) throw new FileKeyError(key);
    return path;
  };

  return {
    async put(key, bytes, options = {}) {
      const path = pathOf(key);
      if (options.maxBytes !== undefined && bytes.byteLength > options.maxBytes) throw new FileTooLargeError(bytes.byteLength, options.maxBytes);
      await mkdir(dirname(path), { recursive: true });
      const temporary = join(dirname(path), `.tmp-${randomUUID()}`);
      await writeFile(temporary, bytes);
      try {
        if (options.overwrite) {
          await rm(path, { force: true });
        }
        // link() fails if the target exists, so a concurrent writer of the same key cannot be overwritten.
        await link(temporary, path);
      } catch (error) {
        if (typeof error === "object" && error !== null && (error as { code?: unknown }).code === "EEXIST") throw new FileExistsError(key);
        throw error;
      } finally {
        await unlink(temporary).catch(() => {});
      }
    },
    async get(key) {
      try {
        return new Uint8Array(await readFile(pathOf(key)));
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },
    async exists(key) {
      try {
        return (await stat(pathOf(key))).isFile();
      } catch (error) {
        if (isMissing(error)) return false;
        throw error;
      }
    },
    async remove(keys) {
      for (const key of keys) await rm(pathOf(key), { force: true });
    },
  };
}

/** The install's data folder: `DATA_DIR`, else `./data` in the working directory. */
export function dataDir(env: Readonly<Record<string, string | undefined>> = process.env): string {
  // The hint keeps the bundler from tracing the whole project for this runtime-only path.
  return resolve(/* turbopackIgnore: true */ process.cwd(), env["DATA_DIR"] || "data");
}

/** The app's file store, under `<DATA_DIR>/files`. */
export function getFileStore(env: Readonly<Record<string, string | undefined>> = process.env): FileStore {
  return createFileStore(join(dataDir(env), "files"));
}

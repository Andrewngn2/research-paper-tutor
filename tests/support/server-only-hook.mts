/**
 * Module resolve hook for tests (see register.mts), giving plain Node the two things Next.js's bundler provides:
 * - `server-only` becomes an empty module;
 * - a relative import without an extension (`./db`) resolves to `./db.ts` or `./db.tsx`, as the app's bundler does;
 * - a package subpath without an exports map (`next/server`) resolves to its `.js` file.
 */
type Resolved = { url: string; shortCircuit?: boolean; format?: string };
type NextResolve = (specifier: string, context: unknown) => Promise<Resolved>;

const EXTENSIONLESS_RELATIVE = /^\.{1,2}\/(?:.*\/)?[^./]+$/;
const PACKAGE_SUBPATH = /^(?:@[^/]+\/)?[^./@][^/]*\/[^.]+$/;

export async function resolve(specifier: string, context: unknown, nextResolve: NextResolve): Promise<Resolved> {
  if (specifier === "server-only") return { url: "data:text/javascript,export {};", shortCircuit: true, format: "module" };
  if (EXTENSIONLESS_RELATIVE.test(specifier)) {
    for (const extension of [".ts", ".tsx"]) {
      try {
        return await nextResolve(`${specifier}${extension}`, context);
      } catch {
        // Try the next extension, then the specifier as written.
      }
    }
  }
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    if (PACKAGE_SUBPATH.test(specifier)) return nextResolve(`${specifier}.js`, context);
    throw error;
  }
}

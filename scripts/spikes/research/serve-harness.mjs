#!/usr/bin/env node
/**
 * T0039 throwaway: serves the text-layer harness for local preview only. Not imported by app code.
 * Usage: node scripts/spikes/research/serve-harness.mjs --papers <dir> --expected <expected.json> [--port 3039]
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pdfjsRoot = resolve(here, "../../../node_modules/pdfjs-dist");
const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".pdf": "application/pdf", ".svg": "image/svg+xml", ".png": "image/png" };

const options = { papers: null, expected: null, port: "3039" };
const argv = process.argv.slice(2);
for (let index = 0; index < argv.length; index += 2) {
  const key = argv[index]?.replace(/^--/, "");
  if (!(key in options) || !argv[index + 1]) throw new Error(`Invalid argument: ${argv[index]}`);
  options[key] = argv[index + 1];
}
if (!options.papers || !options.expected) throw new Error("--papers and --expected are required");

/** Resolve a request path under a root, refusing anything that escapes it. */
function inside(root, relative) {
  const target = resolve(root, `.${sep}${decodeURIComponent(relative)}`);
  return target === root || target.startsWith(`${root}${sep}`) ? target : null;
}

const routes = [
  { prefix: "/pdfjs/", root: pdfjsRoot },
  { prefix: "/papers/", root: resolve(options.papers) },
];

createServer(async (request, response) => {
  try {
    const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
    let file = null;
    if (pathname === "/") file = join(here, "text-layer-harness.html");
    else if (pathname === "/page-text.mjs") file = join(here, "page-text.mjs");
    else if (pathname === "/expected.json") file = resolve(options.expected);
    else {
      const route = routes.find((entry) => pathname.startsWith(entry.prefix));
      file = route ? inside(route.root, pathname.slice(route.prefix.length)) : null;
    }
    if (!file) { response.writeHead(404).end("Not found"); return; }
    const body = await readFile(file);
    response.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" }).end(body);
  } catch {
    response.writeHead(404).end("Not found");
  }
}).listen(Number(options.port), "127.0.0.1", () => {
  process.stdout.write(`T0039 harness on http://127.0.0.1:${options.port}/\n`);
});

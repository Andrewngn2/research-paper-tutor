/**
 * Loaded before every test file (`node --import ./tests/support/register.mts --test …`, T0137). Next.js resolves the
 * `server-only` marker at build time; plain Node has no such package, so here it resolves to an empty module and
 * server modules (the stores) can be tested directly.
 */
import { register } from "node:module";

register("./server-only-hook.mts", import.meta.url);

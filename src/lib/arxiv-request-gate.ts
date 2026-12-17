import "server-only";
import { getDb } from "./db";
import { createArxivRequestGate, type RequestGate } from "./ingestion/arxiv-fetch";

/** The global arXiv request gate on the app's database (the gate itself is in arxiv-fetch.ts). */
export const withArxivRequestLease: RequestGate = async (operation, signal) => createArxivRequestGate(getDb())(operation, signal);

// Cheerio's selector engine expects the isTag re-export removed in domutils 4.
export * from "domutils-patched";
export { isTag } from "domhandler";

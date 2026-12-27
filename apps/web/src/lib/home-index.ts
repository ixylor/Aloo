import { availableTools, tools } from "../../../../packages/tool-registry/src/index";
import { findTools, phraseFinder, rankTools } from "../../../../packages/tool-registry/src/search";
import words from "./search-words.json";

/** What the homepage search looks through. Loaded when someone first uses the search or adds a file. */
export const index = availableTools();
/** Planned tools, so a search for one says it is coming instead of "no match". */
export const soon = tools.filter((tool) => tool.status === "soon");
const scores = phraseFinder(words);

export function searchIndex(query: string, candidates = index) {
  return findTools(candidates, query, scores);
}

export function plannedMatches(query: string) {
  return rankTools(soon, query).slice(0, 4).map((tool) => tool.name);
}

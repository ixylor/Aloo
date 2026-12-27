import { availableTools, tools } from "../../../../packages/tool-registry/src/index";

/** What the homepage search looks through. Loaded when someone first uses the search or adds a file. */
export const index = availableTools();
/** Planned tools, so a search for one says it is coming instead of "no match". */
export const soon = tools.filter((tool) => tool.status === "soon");

import { changeCase, type CaseMode } from "../../lib/text";

export const compute = ([text]: string[], { mode }: { mode: CaseMode }) => changeCase(text, mode);

import type { MaskSession } from "../../../../engines/mask/js/mask";
import type { FindRequest, MaskSourceId } from "../tools/remove-background/settings";

/** Makes the first guess of what to keep. A source fills the session's base mask, either with
 * findPlain or with setBase (any resolution; the guided filter sharpens it afterwards), and
 * returns how many background colours it knows (0 when it does not know them). */
export type MaskSource = (
  session: MaskSession, request: FindRequest, signal: AbortSignal, progress?: (value: number) => void,
) => Promise<number>;

export const maskSources: Record<MaskSourceId, MaskSource | undefined> = {
  plain: async (session, { tolerance }) => session.findPlain({ tolerance, edge: 120 + tolerance * 4 }),
  // MODNet and its runtime load only now, the first time a person is looked for.
  people: async (session, _request, signal, progress) =>
    (await import("./person-finder")).findPerson(session, signal, progress),
};

import type { MaskSession } from "../../../../engines/mask/js/mask";
import type { FindRequest, MaskSourceId } from "../tools/remove-background/settings";
import type { MatteSize } from "../lib/person-matte";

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

export async function wholePersonMask(pixels: Uint8ClampedArray, size: MatteSize, signal: AbortSignal,
  progress: (value: number) => void): Promise<{ mask: Uint8Array } | { unavailable: string }> {
  const { findPersonMask, FinderUnavailable } = await import("./person-finder");
  try {
    return { mask: await findPersonMask(pixels, size, signal, progress) };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof FinderUnavailable) return { unavailable: error.message };
    throw error;
  }
}

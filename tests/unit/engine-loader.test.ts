import { describe, it, expect, vi } from "vitest";
import { createEngineLoader } from "../../packages/engine-loader/src/index";

describe("engine loader", () => {
  it("initializes an engine once even with concurrent loads", async () => {
    const loader = createEngineLoader();
    const factory = vi.fn(async () => { await new Promise((r) => setTimeout(r, 20)); return { ok: 1 }; });
    const [a, b, c] = await Promise.all([
      loader.load("x", factory), loader.load("x", factory), loader.load("x", factory),
    ]);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(loader.isLoaded("x")).toBe(true);
  });

  it("does not cache failures: a later load retries", async () => {
    const loader = createEngineLoader();
    let n = 0;
    const factory = async () => { n++; if (n === 1) throw new Error("boom"); return "ok"; };
    await expect(loader.load("y", factory)).rejects.toThrow("boom");
    expect(loader.isLoaded("y")).toBe(false);
    await expect(loader.load("y", factory)).resolves.toBe("ok");
  });

  it("reports progress through opts.onProgress", async () => {
    const loader = createEngineLoader();
    const seen: number[] = [];
    await loader.load("p", async (ctx) => { ctx.progress(0.5); ctx.progress(1); return 1; },
      { onProgress: (p) => seen.push(p) });
    expect(seen).toEqual([0.5, 1]);
  });

  it("supports cancellation via AbortSignal", async () => {
    const loader = createEngineLoader();
    const ac = new AbortController();
    const p = loader.load("slow", (ctx) => new Promise((res, rej) => {
      const t = setTimeout(() => res(1), 1000);
      ctx.signal.addEventListener("abort", () => { clearTimeout(t); rej(new DOMException("Aborted", "AbortError")); });
    }), { signal: ac.signal });
    ac.abort();
    await expect(p).rejects.toThrow(/abort/i);
    expect(loader.isLoaded("slow")).toBe(false);
  });

  it("release() calls dispose and forgets the engine", async () => {
    const loader = createEngineLoader();
    const dispose = vi.fn();
    await loader.load("d", async () => ({ dispose }));
    loader.release("d");
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(loader.isLoaded("d")).toBe(false);
  });
});

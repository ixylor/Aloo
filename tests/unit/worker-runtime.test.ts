import { describe, it, expect } from "vitest";
import { runTask, serveTasks } from "../../packages/worker-runtime/src/index";

function pair() {
  const ch = new MessageChannel();
  ch.port1.start(); ch.port2.start();
  return { main: ch.port1 as any, worker: ch.port2 as any, close: () => { ch.port1.close(); ch.port2.close(); } };
}

describe("worker runtime", () => {
  it("runs a task and returns its result", async () => {
    const { main, worker, close } = pair();
    serveTasks(worker, { add: async (p: { a: number; b: number }) => p.a + p.b });
    await expect(runTask(main, "add", { a: 2, b: 3 })).resolves.toBe(5);
    close();
  });

  it("streams progress events", async () => {
    const { main, worker, close } = pair();
    serveTasks(worker, {
      work: async (_p: unknown, ctx: any) => { ctx.progress(0.25); ctx.progress(0.75); return "done"; },
    });
    const seen: number[] = [];
    await expect(runTask(main, "work", null, { onProgress: (p) => seen.push(p) })).resolves.toBe("done");
    expect(seen).toEqual([0.25, 0.75]);
    close();
  });

  it("propagates errors with their message", async () => {
    const { main, worker, close } = pair();
    serveTasks(worker, { fail: async () => { throw new Error("bad file"); } });
    await expect(runTask(main, "fail", null)).rejects.toThrow("bad file");
    close();
  });

  it("rejects unknown task types", async () => {
    const { main, worker, close } = pair();
    serveTasks(worker, {});
    await expect(runTask(main, "nope", null)).rejects.toThrow(/unknown task/i);
    close();
  });

  it("concurrent tasks resolve to their own results", async () => {
    const { main, worker, close } = pair();
    serveTasks(worker, {
      echo: async (p: number) => { await new Promise((r) => setTimeout(r, 30 - p * 10)); return p; },
    });
    const r = await Promise.all([0, 1, 2].map((i) => runTask(main, "echo", i)));
    expect(r).toEqual([0, 1, 2]);
    close();
  });

  it("cancels: signal aborts the task on both sides", async () => {
    const { main, worker, close } = pair();
    let sawAbort = false;
    serveTasks(worker, {
      long: (_p: unknown, ctx: any) => new Promise((res) => {
        ctx.signal.addEventListener("abort", () => { sawAbort = true; res("ignored"); });
      }),
    });
    const ac = new AbortController();
    const p = runTask(main, "long", null, { signal: ac.signal });
    setTimeout(() => ac.abort(), 10);
    await expect(p).rejects.toThrow(/abort/i);
    await new Promise((r) => setTimeout(r, 20));
    expect(sawAbort).toBe(true);
    close();
  });

  it("passes ArrayBuffers through as transferables", async () => {
    const { main, worker, close } = pair();
    serveTasks(worker, { len: async (b: ArrayBuffer) => b.byteLength });
    const buf = new ArrayBuffer(1024);
    await expect(runTask(main, "len", buf, { transfer: [buf] })).resolves.toBe(1024);
    expect(buf.byteLength).toBe(0); // detached => it was transferred, not copied
    close();
  });
});

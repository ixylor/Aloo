import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import {
  answerTimeout, closeWhenDelivered, encodeControl, flushTimeout, parseControl, type Closable,
} from "../../apps/web/src/lib/send-files";

/** A stand-in data channel: its buffer drains, messages arrive and it closes when told to. */
function fakeChannel(buffered: number) {
  const listeners = new Map<string, Set<(event: { data?: unknown }) => void>>();
  const fire = (type: string, event: { data?: unknown } = {}) => {
    for (const listener of [...(listeners.get(type) ?? [])]) listener(event);
  };
  const channel: Closable & { drain(to: number): void; receive(data: unknown): void; remoteClose(): void; count(): number } = {
    bufferedAmount: buffered,
    bufferedAmountLowThreshold: 1024,
    readyState: "open",
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
    drain(to) {
      const before = channel.bufferedAmount;
      channel.bufferedAmount = to;
      if (before > channel.bufferedAmountLowThreshold && to <= channel.bufferedAmountLowThreshold) fire("bufferedamountlow");
    },
    receive(data) { fire("message", { data }); },
    remoteClose() {
      channel.readyState = "closed";
      fire("close");
    },
    count: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
  };
  return channel;
}

describe("closing after a last message", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("the acknowledgement survives a round trip", () => {
    expect(parseControl(encodeControl({ t: "cancel-ack" }))).toEqual({ t: "cancel-ack" });
  });

  it("closes a channel that is no longer open right away", () => {
    const channel = fakeChannel(0);
    channel.readyState = "closing";
    const close = vi.fn();
    closeWhenDelivered(channel, close);
    expect(close).toHaveBeenCalledTimes(1);
    expect(channel.count()).toBe(0);
  });

  it("waits for the data queued before the cancel to leave, however long that takes within the limit", () => {
    const channel = fakeChannel(4 * 1024 * 1024);
    const close = vi.fn();
    closeWhenDelivered(channel, close);
    expect(channel.bufferedAmountLowThreshold).toBe(0);
    // Far longer than the wait for an answer: a slow connection still has data ahead of the cancel.
    vi.advanceTimersByTime(answerTimeout * 3);
    channel.drain(1024);
    vi.advanceTimersByTime(answerTimeout);
    expect(close).not.toHaveBeenCalled();
    // Once it has all left, the other device gets a little while to answer.
    channel.drain(0);
    vi.advanceTimersByTime(answerTimeout - 1);
    expect(close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(channel.count()).toBe(0);
  });

  it("closes as soon as the other device says the cancel arrived", () => {
    const channel = fakeChannel(0);
    const close = vi.fn();
    closeWhenDelivered(channel, close);
    channel.receive(new ArrayBuffer(8));
    channel.receive(encodeControl({ t: "ack", n: 5 }));
    channel.receive("not a message");
    expect(close).not.toHaveBeenCalled();
    channel.receive(encodeControl({ t: "cancel-ack" }));
    expect(close).toHaveBeenCalledTimes(1);
    channel.receive(encodeControl({ t: "cancel-ack" }));
    vi.advanceTimersByTime(flushTimeout + answerTimeout);
    expect(close).toHaveBeenCalledTimes(1);
    expect(channel.count()).toBe(0);
  });

  it("closes when the other device cancels too, or closes the connection itself", () => {
    const both = fakeChannel(100);
    const closeBoth = vi.fn();
    closeWhenDelivered(both, closeBoth);
    both.receive(encodeControl({ t: "cancel" }));
    expect(closeBoth).toHaveBeenCalledTimes(1);

    const remote = fakeChannel(100);
    const closeRemote = vi.fn();
    closeWhenDelivered(remote, closeRemote);
    remote.remoteClose();
    expect(closeRemote).toHaveBeenCalledTimes(1);
    expect(remote.count()).toBe(0);
  });

  it("never waits forever", () => {
    const stuck = fakeChannel(1);
    const close = vi.fn();
    closeWhenDelivered(stuck, close);
    vi.advanceTimersByTime(flushTimeout - 1);
    expect(close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(stuck.count()).toBe(0);

    const silent = fakeChannel(0);
    const closeSilent = vi.fn();
    closeWhenDelivered(silent, closeSilent);
    vi.advanceTimersByTime(answerTimeout);
    expect(closeSilent).toHaveBeenCalledTimes(1);
  });
});

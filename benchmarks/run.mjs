import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { arch, cpus, platform, release, tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { crc32 } from "./javascript/crc32.mjs";
import { engineSources, findZig, nativeSuffix, root, run } from "../scripts/zig.mjs";

const warmups = 3;
const runs = 15;
const byteLength = 64 * 1024 * 1024;
const chunkSize = 8 * 1024 * 1024;

function stats(values) {
  if (values.length !== runs || !values.every((value) => Number.isFinite(value) && value > 0)) {
    throw new Error("The benchmark did not produce a full set of valid timings.");
  }
  const sorted = values.toSorted((a, b) => a - b);
  return { median: sorted[Math.floor(runs / 2)], p90: sorted[Math.ceil(runs * 0.9) - 1] };
}

function throughput(milliseconds) {
  return stats(milliseconds.map((time) => byteLength / 1e6 / (time / 1000)));
}

function timeRuns(task, expected) {
  const times = [];
  for (let i = -warmups; i < runs; i++) {
    const start = performance.now();
    const result = task();
    const elapsed = performance.now() - start;
    if (expected !== undefined && result !== expected) {
      throw new Error(`CRC mismatch: expected ${expected}, received ${result}.`);
    }
    if (i >= 0) times.push(elapsed);
  }
  return times;
}

let temporary;
try {
  const zig = findZig();
  const binary = engineSources().find(({ name }) => name === "binary");
  temporary = mkdtempSync(join(tmpdir(), "alloo-bench-"));
  const executable = join(temporary, `bench_crc32${nativeSuffix}`);
  run(process.execPath, [join(root, "scripts/build-wasm.mjs")]);
  run(zig, [
    "cc", "-std=c17", "-Wall", "-Wextra", "-Werror", "-O2",
    ...binary.sources, join(root, "benchmarks/native-c/bench_crc32.c"), "-o", executable,
  ]);
  const native = JSON.parse(run(executable, [], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }));
  const wasmBytes = readFileSync(join(binary.build, "binary.wasm"));
  const module = await WebAssembly.compile(wasmBytes);
  const instantiate = timeRuns(() => new WebAssembly.Instance(module));

  const buffer = new Uint8Array(byteLength);
  let state = 1;
  for (let i = 0; i < buffer.length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    buffer[i] = state & 255;
  }
  const chunks = [];
  for (let i = 0; i < buffer.length; i += chunkSize) {
    chunks.push(buffer.subarray(i, i + chunkSize));
  }

  const wasm = new WebAssembly.Instance(module).exports;
  const pointer = wasm.alloo_alloc(chunkSize);
  if (!pointer) throw new Error("Could not allocate the WASM benchmark buffer.");

  let copy;
  let wasmCrc;
  try {
    const memory = new Uint8Array(wasm.memory.buffer);
    copy = timeRuns(() => {
      for (const chunk of chunks) memory.set(chunk, pointer);
    });
    wasmCrc = timeRuns(() => {
      let previous = 0;
      for (const chunk of chunks) {
        memory.set(chunk, pointer);
        previous = wasm.alloo_crc32(pointer, chunk.length, previous);
      }
      return previous >>> 0;
    }, native.crc32);
  } finally {
    wasm.alloo_free(pointer);
  }
  const javascript = timeRuns(() => crc32(buffer), native.crc32);
  const result = {
    measuredAt: new Date().toISOString(),
    environment: {
      platform: platform(), osRelease: release(), arch: arch(),
      cpu: cpus()[0]?.model, node: process.version,
      zig: run(zig, ["version"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim(),
    },
    byteLength, warmups, runs, crc32: native.crc32.toString(16).padStart(8, "0"),
    throughputMBps: {
      "Native C": throughput(native.milliseconds),
      "WASM including copy": throughput(wasmCrc),
      JavaScript: throughput(javascript),
    },
    wasmMilliseconds: { instantiateCompiledModule: stats(instantiate), copyIn64MiB: stats(copy) },
  };

  const directory = join(root, "benchmarks/results");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "latest.json"), JSON.stringify(result, null, 2) + "\n");

  console.log(`CRC32 ${result.crc32} matched across all three implementations.`);
  for (const [label, { median, p90 }] of Object.entries(result.throughputMBps)) {
    console.log(`${label}: median ${median.toFixed(1)} MB/s, p90 ${p90.toFixed(1)} MB/s`);
  }
  const { instantiateCompiledModule, copyIn64MiB } = result.wasmMilliseconds;
  console.log(`WASM instantiation (compiled module): median ${instantiateCompiledModule.median.toFixed(3)} ms, p90 ${instantiateCompiledModule.p90.toFixed(3)} ms`);
  console.log(`WASM copy-in (64 MiB): median ${copyIn64MiB.median.toFixed(3)} ms, p90 ${copyIn64MiB.p90.toFixed(3)} ms`);
} catch (error) {
  console.error(`Benchmark failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (temporary) rmSync(temporary, { recursive: true, force: true });
}

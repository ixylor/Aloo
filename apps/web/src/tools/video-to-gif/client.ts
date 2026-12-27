import { outputFiles } from "../shared/output-file";
import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes } from "../../lib/format";
import { clampRange, formatTime, gifName, gifProblem, gifSize, type ProbeInfo } from "../../lib/media";
import { listenForImages } from "../shared/image-client";
import { element, messageOf, seconds } from "../shared/pdf-client";
import { mediaWorker } from "../shared/media-client";
import type { EstimateReply, GifReply, GifRequest } from "../../workers/media";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $<HTMLElement>("gif-status");
const clip = $<HTMLElement>("gif-clip");
const fileLine = $<HTMLElement>("gif-file");
const video = $<HTMLVideoElement>("gif-video");
const noPlay = $<HTMLElement>("gif-noplay");
const startInput = $<HTMLInputElement>("gif-start");
const endInput = $<HTMLInputElement>("gif-end");
const lengthLine = $<HTMLElement>("gif-length");
const width = $<HTMLSelectElement>("gif-width");
const fps = $<HTMLSelectElement>("gif-fps");
const colors = $<HTMLSelectElement>("gif-colors");
const dither = $<HTMLSelectElement>("gif-dither");
const estimate = $<HTMLElement>("gif-estimate");
const go = $<HTMLButtonElement>("gif-go");
const results = $<HTMLElement>("gif-results");

let file: File | undefined;
let info: ProbeInfo | undefined;
let duration = 0;
let videoUrl = "";
let links: string[] = [];
let making: AbortController | undefined;
let guessing: AbortController | undefined;
let guessTimer = 0;

function clearResults() {
  for (const url of links) URL.revokeObjectURL(url);
  links = [];
  results.hidden = true;
  results.replaceChildren();
}

function request(): GifRequest | null {
  if (!file || !info?.video) return null;
  return {
    file, start: Number(startInput.value), end: Number(endInput.value), width: Number(width.value),
    fps: Number(fps.value), colors: Number(colors.value), dither: dither.value as GifRequest["dither"],
  };
}

/** Checks the settings, shows the clip's length and size, and says what is wrong if anything. */
function check() {
  const job = request();
  if (!job || !info?.video) return null;
  const { width: w, height: h } = gifSize(info.video, job.width);
  const length = job.end - job.start;
  const frames = Math.max(1, Math.ceil(length * job.fps));
  const problem = Number.isFinite(length) && length > 0
    ? gifProblem(w, h, job.fps, length) : "The end must be after the start.";
  lengthLine.textContent = problem ?? `${formatTime(job.start)} to ${formatTime(job.end)} · ${length.toFixed(1)} s · ${w} × ${h} pixels · ${frames} frames`;
  lengthLine.dataset.state = problem ? "error" : "";
  go.disabled = !!problem || !!making;
  return problem ? null : job;
}

function scheduleEstimate() {
  guessing?.abort();
  clearTimeout(guessTimer);
  const job = check();
  estimate.textContent = "";
  if (!job) return;
  guessTimer = window.setTimeout(async () => {
    const controller = guessing = new AbortController();
    estimate.textContent = "Working out the size…";
    try {
      const reply = await runTask<EstimateReply>(mediaWorker(), "estimate", job, { signal: controller.signal });
      if (guessing !== controller) return;
      estimate.textContent = `About ${formatBytes(reply.bytes)} (worked out by making the first ${reply.sampled.toFixed(1)} s).`;
    } catch (error) {
      if (guessing === controller) estimate.textContent = "";
      void error;
    }
  }, 450);
}

function setRange(start: number, end: number) {
  const range = clampRange(start, end, duration);
  startInput.value = range.start.toFixed(1);
  endInput.value = range.end.toFixed(1);
  startInput.max = endInput.max = duration.toFixed(1);
  scheduleEstimate();
}

async function open(chosen: File) {
  making?.abort();
  guessing?.abort();
  clearResults();
  file = chosen;
  info = undefined;
  go.disabled = true;
  if (videoUrl) URL.revokeObjectURL(videoUrl);
  videoUrl = URL.createObjectURL(chosen);
  noPlay.hidden = true;
  video.src = videoUrl;
  clip.hidden = true;
  status.dataset.state = "";
  status.textContent = `Opening ${chosen.name}…`;
  try {
    const found = await runTask<ProbeInfo>(mediaWorker(), "probe", { file: chosen });
    if (file !== chosen) return;
    if (!found.video) throw new Error("This file has no video.");
    if (!found.video.decodable) {
      throw new Error(`This video is stored in a way Alloo can't open yet (${found.video.codec}). Try an MP4 or WebM video.`);
    }
    info = found;
    duration = found.video.duration > 0 ? found.video.duration : found.duration;
    if (!(duration > 0)) duration = 3;
    status.textContent = "";
    fileLine.replaceChildren(element("strong", chosen.name),
      ` · ${formatTime(duration)} · ${found.video.width} × ${found.video.height} · ${formatBytes(chosen.size)}`);
    clip.hidden = false;
    setRange(0, Math.min(duration, 3));
  } catch (error) {
    if (file !== chosen) return;
    clip.hidden = true;
    status.dataset.state = "error";
    status.textContent = messageOf(error, "This video could not be opened.");
  }
}

async function make() {
  const job = check();
  if (!job) return;
  guessing?.abort();
  clearResults();
  const controller = making = new AbortController();
  go.disabled = true;
  const row = element("article");
  row.className = "result";
  const line = element("p", "Making the GIF…");
  const progress = element("progress");
  progress.max = 1;
  progress.setAttribute("aria-label", "Making the GIF");
  const stop = element("button", "Stop");
  stop.type = "button";
  stop.addEventListener("click", () => controller.abort());
  row.append(line, progress, stop);
  results.replaceChildren(row);
  results.hidden = false;
  try {
    const reply = await runTask<GifReply>(mediaWorker(), "gif", job, {
      signal: controller.signal, onProgress: (value) => { progress.value = value; },
    });
    const url = URL.createObjectURL(reply.blob);
    links.push(url);
    const name = gifName(job.file.name);
    const picture = element("img");
    picture.src = url;
    picture.alt = `The GIF made from ${job.file.name}`;
    const link = element("a", `Download ${name}`);
    link.className = "download";
    link.href = url;
    link.download = name;
    outputFiles.set(link, reply.blob);
    row.dataset.state = "done";
    line.replaceChildren(element("strong", name), ` · ${formatBytes(reply.blob.size)} · made in ${seconds(reply.milliseconds)} s`);
    row.replaceChildren(line, picture, link);
  } catch (error) {
    row.dataset.state = "error";
    line.textContent = controller.signal.aborted ? "Stopped." : messageOf(error, "The GIF could not be made.");
    row.replaceChildren(line);
    if (controller.signal.aborted) mediaWorker.stop();
  } finally {
    if (making === controller) making = undefined;
    check();
  }
}

listenForImages((files) => {
  const chosen = Array.from(files)[0];
  if (chosen) void open(chosen);
}, (pasted) => pasted.type.startsWith("video/") || pasted.type === "image/gif");

video.addEventListener("error", () => { if (video.src) noPlay.hidden = false; });
$("gif-mark-start").addEventListener("click", () => setRange(video.currentTime, Math.max(Number(endInput.value), video.currentTime + 0.1)));
$("gif-mark-end").addEventListener("click", () => setRange(Number(startInput.value), video.currentTime));
for (const input of [startInput, endInput]) {
  input.addEventListener("input", scheduleEstimate);
  input.addEventListener("change", () => setRange(Number(startInput.value) || 0, Number(endInput.value) || 0));
}
for (const select of [width, fps, colors, dither]) select.addEventListener("change", scheduleEstimate);
go.addEventListener("click", () => void make());

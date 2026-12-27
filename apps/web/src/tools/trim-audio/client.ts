import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes } from "../../lib/format";
import {
  clampRange, engineFormat, formatChoices, formatTime, trimmedName, type ProbeInfo, type SavedFormat,
} from "../../lib/media";
import { listenForImages } from "../shared/image-client";
import { element, messageOf, seconds } from "../shared/pdf-client";
import { mediaWorker } from "../shared/media-client";
import type { AudioReply, AudioRequest } from "../../workers/media";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $<HTMLElement>("trim-status");
const editor = $<HTMLElement>("trim-editor");
const fileLine = $<HTMLElement>("trim-file");
const canvas = $<HTMLCanvasElement>("trim-wave");
const player = $<HTMLAudioElement>("trim-audio");
const startInput = $<HTMLInputElement>("trim-start");
const endInput = $<HTMLInputElement>("trim-end");
const lengthLine = $<HTMLElement>("trim-length");
const fadeIn = $<HTMLInputElement>("trim-fade-in");
const fadeOut = $<HTMLInputElement>("trim-fade-out");
const format = $<HTMLSelectElement>("trim-format");
const formatNote = $<HTMLElement>("trim-format-note");
const go = $<HTMLButtonElement>("trim-go");
const results = $<HTMLElement>("trim-results");

const peakCount = 1200;
let file: File | undefined;
let info: ProbeInfo | undefined;
let duration = 0;
let peaks: Float32Array | undefined;
let start = 0, end = 0;
let audioUrl = "";
let links: string[] = [];
let making: AbortController | undefined;

const fades = () => (Number(fadeIn.value) || 0) > 0 || (Number(fadeOut.value) || 0) > 0;

function draw() {
  const ratio = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(canvas.clientWidth * ratio)), h = Math.max(1, Math.round(canvas.clientHeight * ratio));
  if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
  const g = canvas.getContext("2d");
  if (!g || !(duration > 0)) return;
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  g.clearRect(0, 0, w, h);
  const x0 = start / duration * w, x1 = end / duration * w;
  g.fillStyle = "rgba(255, 176, 32, .35)";
  g.fillRect(x0, 0, x1 - x0, h);
  if (peaks) {
    const count = peaks.length / 2;
    for (let x = 0; x < w; x++) {
      const from = Math.floor(x / w * count), to = Math.max(from + 1, Math.floor((x + 1) / w * count));
      let low = 0, high = 0;
      for (let i = from; i < to && i < count; i++) {
        low = Math.min(low, peaks[2 * i]);
        high = Math.max(high, peaks[2 * i + 1]);
      }
      const inside = x >= x0 && x <= x1;
      g.fillStyle = inside ? (dark ? "#fff" : "#1a1b4b") : (dark ? "#777b95" : "#9aa0b4");
      const top = (1 - Math.min(1, high)) * h / 2, bottom = (1 - Math.max(-1, low)) * h / 2;
      g.fillRect(x, top, 1, Math.max(1, bottom - top));
    }
  }
  g.fillStyle = dark ? "#ffb020" : "#1a1b4b";
  g.fillRect(Math.min(x0, w - 3 * ratio), 0, 3 * ratio, h);
  g.fillRect(Math.max(0, x1 - 3 * ratio), 0, 3 * ratio, h);
}

function refreshFormats() {
  if (!info) return;
  const previous = format.value as SavedFormat;
  const choices = formatChoices(info, fades());
  format.replaceChildren(...choices.map(({ value, label }) => {
    const option = element("option", label);
    option.value = value;
    return option;
  }));
  format.value = choices.some((choice) => choice.value === previous) ? previous : choices[0].value;
  formatNote.textContent = !choices.some((choice) => choice.value === "same")
    ? (fades() ? "Fades need the sound to be saved again, and Alloo can't save this format, so choose another." : "Alloo can't save this format, so choose another.")
    : "";
}

function check() {
  const length = end - start;
  const fade = (Number(fadeIn.value) || 0) + (Number(fadeOut.value) || 0);
  const problem = !(length > 0) ? "The end must be after the start."
    : fade > length + 1e-6 ? "The fades are longer than the part you keep." : "";
  lengthLine.textContent = problem || `Keeping ${formatTime(start)} to ${formatTime(end)} (${formatTime(length)}) of ${formatTime(duration)}.`;
  go.disabled = !!problem || !!making || !info;
  return !problem;
}

function setRange(s: number, e: number, typed = false) {
  ({ start, end } = clampRange(s, e, duration, 0.05));
  if (!typed || document.activeElement !== startInput) startInput.value = start.toFixed(2);
  if (!typed || document.activeElement !== endInput) endInput.value = end.toFixed(2);
  check();
  draw();
}

function clearResults() {
  for (const url of links) URL.revokeObjectURL(url);
  links = [];
  results.hidden = true;
  results.replaceChildren();
}

async function open(chosen: File) {
  making?.abort();
  clearResults();
  file = chosen;
  info = undefined;
  peaks = undefined;
  go.disabled = true;
  editor.hidden = true;
  status.textContent = `Opening ${chosen.name}…`;
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = URL.createObjectURL(chosen);
  player.src = audioUrl;
  try {
    const found = await runTask<ProbeInfo>(mediaWorker(), "probe", { file: chosen });
    if (file !== chosen) return;
    if (!found.audio) throw new Error("This file has no sound.");
    if (!found.audio.decodable) throw new Error(`This sound is stored in a way Alloo can't open yet (${found.audio.codec}).`);
    info = found;
    duration = found.audio.duration > 0 ? found.audio.duration : found.duration;
    if (!(duration > 0)) throw new Error("The length of this sound could not be found. It may be damaged.");
    fileLine.replaceChildren(element("strong", chosen.name), ` · ${formatTime(duration)} · ${formatBytes(chosen.size)}`);
    status.textContent = "Drawing the waveform…";
    editor.hidden = false;
    refreshFormats();
    setRange(0, duration);
    peaks = await runTask<Float32Array>(mediaWorker(), "peaks", { file: chosen, count: peakCount });
    if (file !== chosen) return;
    status.textContent = "";
    draw();
  } catch (error) {
    if (file !== chosen) return;
    if (!info) editor.hidden = true;
    status.textContent = messageOf(error, "This sound could not be opened.");
  }
}

async function make() {
  if (!file || !info || !check()) return;
  const chosen = engineFormat(info, format.value as SavedFormat, fades());
  if (!chosen) return;
  clearResults();
  const controller = making = new AbortController();
  go.disabled = true;
  const job: AudioRequest = {
    file, start, end, fadeIn: Number(fadeIn.value) || 0, fadeOut: Number(fadeOut.value) || 0, format: chosen,
  };
  const row = element("article");
  row.className = "result";
  const line = element("p", "Trimming…");
  const progress = element("progress");
  progress.max = 1;
  progress.setAttribute("aria-label", "Trimming");
  const stop = element("button", "Stop");
  stop.type = "button";
  stop.addEventListener("click", () => controller.abort());
  row.append(line, progress, stop);
  results.replaceChildren(row);
  results.hidden = false;
  try {
    const reply = await runTask<AudioReply>(mediaWorker(), "audio", job, {
      signal: controller.signal, onProgress: (value) => { progress.value = value; },
    });
    const url = URL.createObjectURL(reply.blob);
    links.push(url);
    const name = trimmedName(job.file.name, reply.extension);
    const preview = element("audio");
    preview.controls = true;
    preview.src = url;
    const link = element("a", `Download ${name}`);
    link.className = "download";
    link.href = url;
    link.download = name;
    row.dataset.state = "done";
    line.replaceChildren(element("strong", name), ` · ${formatTime(end - start)} · ${formatBytes(reply.blob.size)} · made in ${seconds(reply.milliseconds)} s`);
    row.replaceChildren(line, preview, link);
  } catch (error) {
    row.dataset.state = "error";
    line.textContent = controller.signal.aborted ? "Stopped." : messageOf(error, "The sound could not be saved.");
    row.replaceChildren(line);
    if (controller.signal.aborted) mediaWorker.stop();
  } finally {
    if (making === controller) making = undefined;
    check();
  }
}

// Dragging on the waveform moves the nearer edge.
let dragging: "start" | "end" | null = null;
const timeAt = (event: PointerEvent) => {
  const box = canvas.getBoundingClientRect();
  return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * duration;
};
canvas.addEventListener("pointerdown", (event) => {
  if (!(duration > 0)) return;
  const t = timeAt(event);
  dragging = Math.abs(t - start) <= Math.abs(t - end) ? "start" : "end";
  canvas.setPointerCapture(event.pointerId);
  setRange(dragging === "start" ? t : start, dragging === "end" ? t : end);
});
canvas.addEventListener("pointermove", (event) => {
  if (!dragging) return;
  const t = timeAt(event);
  setRange(dragging === "start" ? t : start, dragging === "end" ? t : end);
});
for (const type of ["pointerup", "pointercancel"]) canvas.addEventListener(type, () => { dragging = null; });

startInput.addEventListener("input", () => setRange(Number(startInput.value) || 0, end, true));
endInput.addEventListener("input", () => setRange(start, Number(endInput.value) || 0, true));
for (const input of [startInput, endInput]) input.addEventListener("change", () => setRange(start, end));
for (const input of [fadeIn, fadeOut]) input.addEventListener("input", () => { refreshFormats(); check(); });
$("trim-play").addEventListener("click", () => {
  player.currentTime = start;
  void player.play();
});
player.addEventListener("timeupdate", () => { if (!player.paused && player.currentTime >= end) player.pause(); });
addEventListener("resize", draw);
go.addEventListener("click", () => void make());

listenForImages((files) => {
  const chosen = Array.from(files)[0];
  if (chosen) void open(chosen);
}, (pasted) => pasted.type.startsWith("audio/"));

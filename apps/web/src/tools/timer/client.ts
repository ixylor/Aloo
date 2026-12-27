import { clockText } from "../../lib/small-tools";

const $ = <T extends HTMLElement>(id: string) => document.querySelector<T>(`#${id}`)!;
const duration = $<HTMLFieldSetElement>("duration");
const fields = ["hours", "minutes", "seconds"].map((id) => $<HTMLInputElement>(id));
const sound = $<HTMLInputElement>("sound");
const clock = $("clock");
const message = $("clock-message");
const start = $<HTMLButtonElement>("start");
const pause = $<HTMLButtonElement>("pause");
const lap = $<HTMLButtonElement>("lap");
const laps = $("laps");
const title = document.title;

let stopwatch = false;
let state: "idle" | "running" | "paused" | "done" = "idle";
let startTime = 0;
let heldTime = 0;
let tick = 0;
let audio: AudioContext | undefined;

function configuredTime() {
  const [hours, minutes, seconds] = fields.map((field) => field.value ? field.valueAsNumber : 0);
  return fields.every((field) => field.validity.valid) ? ((hours * 60 + minutes) * 60 + seconds) * 1000 : 0;
}

function currentTime() {
  const delta = state === "running" ? Math.max(0, Date.now() - startTime) : 0;
  return stopwatch ? heldTime + delta : Math.max(0, heldTime - delta);
}

function prepareSound() {
  if (!sound.checked || !window.AudioContext) return;
  try {
    audio ??= new AudioContext();
    void audio.resume().catch(() => {});
  } catch {
    // The on-screen alert is available if sound cannot start.
  }
}

function beep() {
  if (!sound.checked || audio?.state !== "running") return;
  // Three beeps: one is easy to miss in a busy room.
  for (let beat = 0; beat < 3; beat++) {
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    const at = audio.currentTime + beat * 0.45;
    tone.frequency.value = 660;
    volume.gain.setValueAtTime(0.2, at);
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.3);
    tone.connect(volume);
    volume.connect(audio.destination);
    tone.onended = () => { tone.disconnect(); volume.disconnect(); };
    tone.start(at);
    tone.stop(at + 0.3);
  }
}

function showControls() {
  const active = state === "running" || state === "paused";
  duration.hidden = stopwatch;
  duration.disabled = active;
  $("sound-option").hidden = stopwatch;
  start.hidden = active;
  pause.hidden = !active;
  pause.textContent = state === "paused" ? "Go on" : "Pause";
  lap.hidden = !stopwatch;
  lap.disabled = state !== "running";
}

function render() {
  const ms = currentTime();
  if (!stopwatch && state === "running" && ms === 0) {
    clearInterval(tick);
    state = "done";
    heldTime = 0;
    message.textContent = "Time is up.";
    document.title = `Time is up. | ${title}`;
    showControls();
    beep();
  }
  const text = clockText(stopwatch ? ms : Math.ceil(ms / 1000) * 1000, stopwatch);
  if (clock.textContent !== text) clock.textContent = text;
}

function run() {
  startTime = Date.now();
  state = "running";
  showControls();
  tick = window.setInterval(render, stopwatch ? 10 : 100);
  render();
}

function reset() {
  clearInterval(tick);
  state = "idle";
  heldTime = stopwatch ? 0 : configuredTime();
  message.textContent = "";
  document.title = title;
  laps.replaceChildren();
  laps.hidden = true;
  showControls();
  render();
}

$("timer-mode").addEventListener("change", (event) => {
  stopwatch = (event.target as HTMLInputElement).value === "stopwatch";
  reset();
});
duration.addEventListener("input", reset);
duration.querySelectorAll<HTMLButtonElement>("[data-minutes]").forEach((button) => {
  button.addEventListener("click", () => {
    fields[0].value = fields[2].value = "0";
    fields[1].value = button.dataset.minutes!;
    reset();
  });
});
sound.addEventListener("change", () => {
  if (state === "running" || state === "paused") prepareSound();
});
start.addEventListener("click", () => {
  reset();
  if (!stopwatch && heldTime === 0) {
    message.textContent = "Set a time above zero using whole hours, minutes and seconds.";
    return;
  }
  if (!stopwatch) prepareSound();
  run();
  pause.focus();
});
pause.addEventListener("click", () => {
  if (state === "paused") {
    if (!stopwatch) prepareSound();
    run();
    return;
  }
  if (state !== "running") return;
  const ms = currentTime();
  if (!stopwatch && ms === 0) {
    render();
    return;
  }
  heldTime = ms;
  clearInterval(tick);
  state = "paused";
  showControls();
  render();
});
lap.addEventListener("click", () => {
  const row = document.createElement("li");
  row.textContent = clockText(currentTime(), true);
  laps.append(row);
  laps.hidden = false;
});
$("reset").addEventListener("click", reset);
document.addEventListener("visibilitychange", render);
window.addEventListener("pageshow", render);
showControls();
render();

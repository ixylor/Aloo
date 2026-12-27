import { runTask } from "../../../../../packages/worker-runtime/src/index";

export function photoPersonFinder(startWorker: () => Worker) {
  const panel = document.querySelector<HTMLElement>("[data-person-finder]")!;
  const status = panel.querySelector<HTMLElement>("[data-person-status]")!;
  const note = panel.querySelector<HTMLElement>("[data-person-note]")!;
  const button = panel.querySelector("button")!;
  const progress = panel.querySelector("progress")!;
  let check = 0;
  return {
    button,
    hide() {
      panel.hidden = true;
      check++;
    },
    resume() {
      panel.hidden = false;
    },
    show(message: string, canFind: boolean, checkFiles = true) {
      const current = ++check;
      status.textContent = message;
      panel.hidden = false;
      button.hidden = !canFind;
      progress.hidden = true;
      if (!canFind) {
        note.hidden = true;
        return;
      }
      button.disabled = false;
      if (!checkFiles) {
        note.hidden = false;
        return;
      }
      void runTask<boolean>(startWorker(), "personFilesReady", undefined).then((ready) => {
        if (current === check) note.hidden = ready;
      }).catch(() => {
        if (current === check) note.hidden = false;
      });
    },
    working(message: string) {
      check++;
      panel.hidden = false;
      status.textContent = message;
      note.hidden = true;
      button.disabled = true;
      progress.hidden = false;
      progress.removeAttribute("value");
    },
    update(value: number) {
      if (value < 100) progress.value = value;
      else progress.removeAttribute("value");
    },
  };
}

/// <reference lib="webworker" />

import { serveTasks, type TaskContext } from "../../../../packages/worker-runtime/src/index";
import { fillSheets, maxCopies, maxPeople, maxSheets, mmToPixels, photoSheetLayout, type Size } from "../lib/photo-sheet";
import { cropRect } from "../tools/shared/crop-frame";
import type { PersonFailure, PersonPhoto, PersonProgress, PersonSource, SheetRequest, SheetResult } from "../tools/passport-photo-sheet/types";
import type { SheetExport } from "../tools/shared/sheet-types";
import { openImage, resizeCanvas } from "./image";
import { drawSheetTile, encodeSheet, exportSheets, sheetCanvas } from "./print-sheet";
import { previewPhoto, serial } from "./photo-tasks";
import { captionHeight, captionLines, type CaptionLines } from "../lib/photo-caption";
import { addCaption } from "./photo-caption";
import { personFilesReady } from "../lib/person-download";
import type { PersonMask } from "./photo-cutout";

const masks = new Map<number, PersonMask>();
let activePeople = new Set<number>();

function keepPeople(ids: number[]) {
  activePeople = new Set(ids.slice(0, maxPeople));
  for (const id of masks.keys()) if (!activePeople.has(id)) masks.delete(id);
}

async function findPeople(people: PersonSource[], { signal, progress, emit }: TaskContext): Promise<PersonFailure[]> {
  const { findPhotoPerson } = await import("./photo-cutout");
  const failures: PersonFailure[] = [];
  let unavailable: string | undefined;
  for (const [index, { id, file }] of people.slice(0, maxPeople).entries()) {
    signal.throwIfAborted();
    if (!activePeople.has(id) || masks.has(id)) continue;
    if (unavailable) {
      failures.push({ id, reason: unavailable });
      continue;
    }
    await emit({ name: file.name, current: index + 1, total: people.length } satisfies PersonProgress);
    try {
      const bitmap = await openImage(file, signal);
      try {
        const result = await findPhotoPerson(bitmap, signal, progress);
        if ("unavailable" in result) {
          unavailable = result.unavailable;
          failures.push({ id, reason: unavailable });
        } else if (activePeople.has(id)) {
          masks.set(id, result.person);
        }
      } finally {
        bitmap.close();
      }
    } catch (error) {
      signal.throwIfAborted();
      failures.push({ id, reason: error instanceof Error ? error.message : "Could not find the person." });
    }
  }
  return failures;
}

async function preparePerson(person: PersonPhoto, photo: Size, background: SheetRequest["background"],
  needsPerson: number[], backgroundErrors: string[], signal: AbortSignal) {
  const bitmap = await openImage(person.file, signal);
  try {
    const width = mmToPixels(photo.width), height = mmToPixels(photo.height);
    const crop = cropRect(bitmap.width, bitmap.height, photo, person.position, person.zoom);
    const context = resizeCanvas(bitmap, width, height, false, crop);
    const canvas = context.canvas;
    try {
      if (background !== "keep") {
        try {
          const { paintPhotoBackground, white, lightBlue } = await import("./photo-cutout");
          const target = background === "white" ? white : lightBlue;
          if (!await paintPhotoBackground(context, target, crop, bitmap, masks.get(person.id), signal)) {
            needsPerson.push(person.id);
          }
        } catch {
          signal.throwIfAborted();
          backgroundErrors.push(person.file.name);
        }
      }
      const strip = captionHeight(height, captionLines(person).length as CaptionLines);
      if (strip) addCaption(context, person, { x: 0, y: height - strip, width, height: strip });
      return canvas;
    } catch (error) {
      canvas.width = canvas.height = 1;
      throw error;
    }
  } finally {
    bitmap.close();
  }
}

async function render(request: SheetRequest, { signal, progress }: TaskContext): Promise<SheetResult> {
  const { people, counts, photo, background, cuttingLines } = request;
  if (people.length > maxPeople || people.length !== counts.length ||
      counts.some((n) => !Number.isInteger(n) || n < 0 || n > maxCopies)) {
    throw new Error("Use up to 20 people and 200 copies per person.");
  }
  keepPeople(people.map(({ id }) => id));
  const { paper, places, capacity } = photoSheetLayout(request.paper, photo, request);
  if (!capacity) throw new Error("This photo size does not fit on this paper.");
  const pages = fillSheets(counts, capacity);
  if (!pages.length || pages.length > maxSheets) throw new Error("Choose enough copies for 1 to 20 sheets.");
  const sheets: Blob[] = [];
  const needsPerson: number[] = [];
  const backgroundErrors: string[] = [];
  // People appear in order across the sheets. Keep just the current crop, even across a page break.
  let current = -1;
  let tile: OffscreenCanvas | undefined;
  try {
    for (const page of pages) {
      signal.throwIfAborted();
      const context = sheetCanvas(paper);
      const { canvas } = context;
      try {
        for (const [index, person] of page.entries()) {
          if (!tile || current !== person) {
            if (tile) tile.width = tile.height = 1;
            tile = await preparePerson(people[person], photo, background, needsPerson, backgroundErrors, signal);
            current = person;
          }
          drawSheetTile(context, tile, places[index], cuttingLines);
        }
        sheets.push(await encodeSheet(canvas, signal));
        progress(sheets.length / pages.length);
      } finally {
        canvas.width = canvas.height = 1;
      }
    }
  } finally {
    if (tile) tile.width = tile.height = 1;
  }
  return { paper, sheets, needsPerson, backgroundErrors };
}

serveTasks<{
  preview: File; render: SheetRequest; export: SheetExport;
  keepPeople: number[]; findPeople: PersonSource[]; personFilesReady: undefined;
}>(self as unknown as DedicatedWorkerGlobalScope, {
  preview: serial(previewPhoto),
  render: serial(render),
  export: serial(exportSheets),
  keepPeople,
  findPeople,
  personFilesReady,
});

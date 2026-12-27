/// <reference lib="webworker" />
/**
 * PDF to text: counts pages (to find out whether the PDF needs its password) and reads the words
 * of every page with the page drawer (PDFium), sending each page as soon as it is read.
 * A password is used for this one job and never kept.
 */
import { serveTasks } from "../../../../../packages/worker-runtime/src/index";
import { maxCharacters, pageParagraphs, type PageText } from "../../lib/pdf-text";
import { closePdf, pageCount, tagged, withPdf } from "../../workers/pdf-render-engine";

export interface CountRequest { file: Blob; password?: string }
export interface CountReply { pages: number }
export interface ExtractRequest { file: Blob; password?: string }
/** Each page is sent as a PageText event. Characters stop being read past `maxCharacters`. */
export interface ExtractReply { pages: number; read: number; empty: number[]; characters: number; milliseconds: number }


serveTasks<{ count: CountRequest; extract: ExtractRequest; close: Record<string, never> }>(
  self as unknown as DedicatedWorkerGlobalScope, {
    count: tagged(async ({ file, password }: CountRequest, { signal }) =>
      ({ pages: await pageCount(file, password, signal) }) satisfies CountReply),

    extract: tagged(({ file, password }: ExtractRequest, { signal, progress, emit }) => {
      const started = performance.now();
      return withPdf(file, password, signal, async (engine, pages) => {
        const empty: number[] = [];
        let characters = 0;
        let read = 0;
        for (let index = 0; index < pages && characters < maxCharacters; index++) {
          signal.throwIfAborted();
          const page = pageParagraphs(index + 1, engine.pageText(index));
          if (!page.lines.length) empty.push(index + 1);
          for (const line of page.lines) characters += line.length + 1;
          read++;
          await emit(page satisfies PageText);
          progress(read / pages);
        }
        return { pages, read, empty, characters, milliseconds: performance.now() - started } satisfies ExtractReply;
      });
    }),

    close: async () => {
      closePdf();
    },
  });

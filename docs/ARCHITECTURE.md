# Architecture

## Folder map

| Path | Purpose |
| --- | --- |
| `apps/web/src/pages/` | Homepage, tool routes, and the 404 page |
| `layouts/`, `components/`, and `styles/` under `apps/web/src/` | Shared layouts, UI, and CSS |
| `apps/web/src/tools/<id>/` | Astro view, browser client, and tool-specific helpers |
| `apps/web/src/workers/` and `apps/web/src/tools/<id>/worker.ts` | Browser workers |
| `apps/web/src/lib/` | Shared browser and data helpers |
| `apps/web/public/` | Static assets and hosting headers |
| `packages/tool-registry/` | Tool and category metadata and search |
| `packages/worker-runtime/` and `packages/engine-loader/` | Worker messages and on-demand engine loading |
| `engines/<name>/` | Engine sources in `src/`, browser wrappers in `js/`, and native tests in `tests/` |
| `scripts/` and `benchmarks/` | Builds, dependency fetches, and benchmarks |
| `services/signaling/` | Send files pairing service |
| `tests/` and `.github/workflows/` | Site test suites and CI |

## One job through the browser

1. `apps/web/src/pages/file-type-detector.astro` renders
   `apps/web/src/tools/file-type-detector/FileTypeDetector.astro`, which imports `./client`.
2. The tool's `client.ts` starts `apps/web/src/workers/file-type.ts` and sends the file to it
   as a `detect` task with `runTask`.
3. The worker's `serveTasks` handler reads the start of the file and calls `loadBinary` from
   `apps/web/src/workers/binary.ts`.
4. That loader uses `packages/engine-loader/src/index.ts` to share the load. It fetches the
   binary engine by its manifest URL and instantiates it through `engines/binary/js/binary.ts`.
5. The wrapper calls the WebAssembly file detector. The worker returns the type and a short
   byte preview in a `result` message. The client shows the result.

## Tool registry

`packages/tool-registry/src/index.ts` holds category names and icons, and each tool's ID,
route, name, description, search keywords, inputs, outputs, engine label, batch and
offline flags, related tools, status, and popularity flag. The engine label is metadata.
The client and worker imports determine which engines actually run.

The homepage uses the registry for tool lists, search data, and file suggestions.
The base layout uses it for page data. `apps/web/src/layouts/ToolPage.astro` uses it for
category labels and related tools. The registry has no engine imports.

Each `available` tool has its own page file, `apps/web/src/pages/<id>.astro`, which puts the
tool's view inside `ToolPage.astro`. Separate files keep every page to the styles and code of its
own tool, so pages do not grow when tools are added. `tests/unit/tool-pages.test.ts` checks that
the page files match the registry. A `soon` tool can appear as a planned entry and has no page.

## Worker runtime

`packages/worker-runtime/src/index.ts` runs tasks over `postMessage`. Each task has an ID.

- The page sends `run` with the task type and payload, `cancel` to stop a task, and `ack` to
  confirm a streamed event.
- The worker sends `progress`, `event`, and a final `result` or `error`.
- When a handler awaits `emit`, it waits for an `ack` after the page's `onEvent` handler
  settles. A callback error rejects the matching `emit`. Extract ZIP uses this to hand
  over one file at a time.
- Aborting the page's `AbortSignal` rejects its promise and sends `cancel`. The worker
  aborts the handler's signal. Handlers must check it or pass it on. A synchronous
  WebAssembly call runs until it returns control to the worker.
- A worker `error` or `messageerror` rejects pending page tasks and removes their
  listeners. The runtime relies on these events and has no timeout for silent exits.
  Clients can reset their worker and start a new one on the next request.

## Engine loader

`packages/engine-loader/src/index.ts` shares an in-flight load and caches its result by ID
within each loader instance. Each caller can cancel its own wait. When the last caller
cancels an unfinished load, the loader aborts the factory's signal and removes the entry.
A failed load also drops its entry, so a later call can retry.

`release(id)` removes the entry and aborts a pending load or calls `dispose()` on a loaded
value that provides it. If a factory finishes after its signal was aborted, the loader
disposes of the late result when possible.

## Engines

| Engine | Language | Job | Third-party code | Tools |
| --- | --- | --- | --- | --- |
| `archive` | C | Read and write ZIPs | miniz for deflate and inflate | Zip files, Extract ZIP. Batch ZIP downloads in Compress image, Resize image, Convert image, and Remove photo details. Split PDF and Save pictures from a PDF, when saving one ZIP. PDF to Word, Excel and PowerPoint (packing the Office files) |
| `binary` | C | File signatures, checksums, byte comparisons, and photo details | None | Find file type, Look inside a file, File checksum, Compare two files, Remove photo details, Join file parts (optional checksum), Send files (transfer checksums) |
| `image` | C | Encode and decode JPEGs | MozJPEG | Compress image (optional encoder), Compress PDF |
| `mask` | C | Make, refine, and apply background masks | None | Remove image background |
| `media` | C | Read audio and video, make GIFs, trim and re-encode audio, draw waveforms | FFmpeg 9.1 (LGPL-only build: no GPL or non-free parts) | Video to GIF, Trim audio |
| `pdf` | C | Read JPEG information and write PDFs from images | None | Images to PDF |
| `ocr` | C++ | Read printed text in pictures (English, Hindi) | Tesseract (LSTM reader only), Leptonica, Zig's C++ exception runtime | OCR PDF, Image to text, and scanned pages in PDF to Word, Excel and PowerPoint |
| `pdfedit` | C++ | Read and edit PDFs | qpdf, zlib, Zig's C++ exception runtime | Merge PDFs, Split PDF, Rotate PDF, Compress PDF, Organize PDF pages, Flatten PDF, Save pictures from a PDF, OCR PDF (invisible text layer), Add watermark to PDF, Add page numbers, Crop PDF, Pages per sheet |
| `pdfrender` | C++ | Draw PDF pages as pictures and read their text | PDFium (with Anti-Grain Geometry, Little CMS, OpenJPEG), FreeType, Abseil, Highway, fast_float, Dragonbox, ICU (character tables only), zlib, MozJPEG | PDF to images, PDF to text, PDF to Word, PDF to Excel, PDF to PowerPoint; any tool through the page drawer API below |
| `qr` | C | Encode QR codes | Nayuki QR Code generator | QR code generator, Send files |

The QR engine loads on demand from the page in both tools. Send files uses a browser worker
for checksums.

`scripts/build-wasm.mjs` builds `image`, `pdfedit`, `pdfrender`, `ocr` and `media` for `wasm32-wasi` with Zig.
The other engines use `wasm32-freestanding` without a C library. Wrappers use the
`alloo_alloc` and `alloo_free` exports to manage buffers in WebAssembly memory.
The QR wrapper uses fixed input and output buffers exposed by the engine.

The build copies `engines/<name>/build/<name>.wasm` to
`apps/web/public/wasm/<name>.<contenthash>.wasm`. The hash comes from the file contents.
`apps/web/src/generated/wasm-manifest.json` is written by the build and maps engine
names to their public URLs. [Dependencies](DEPENDENCIES.md)

## PDF page drawer

`engines/pdfrender` is PDFium compiled to WebAssembly by `scripts/pdfium.mjs` (sources fetched and
checked by `scripts/fetch-pdfium.mjs`; no JavaScript, XFA forms, Skia or system fonts; Anti-Grain
Geometry draws the pages). Its C interface is `engines/pdfrender/src/alloo_pdfrender.h` and its
wrapper `engines/pdfrender/js/pdfrender.ts`. Pages are drawn on white as RGBA, at most 64
megapixels and 32,768 pixels a side.

Any tool can draw pages without the PDF to images page:

- From a page: `apps/web/src/lib/pdf-render-client.ts` starts the shared worker
  (`apps/web/src/workers/pdf-render.ts`) and offers
  `renderPage(file: Blob, pageIndex, { dpi } | { width }, plus optional password, quarterTurns and
  signal) → Promise<ImageBitmap>`, `pageCount(file, { password? })` and `isEncrypted(file)`.
  `pageIndex` counts from 0. `stopPdfRenderWorker()` ends the worker.
- From inside another worker: `apps/web/src/workers/pdf-render-engine.ts` has the same calls
  (`renderPage`, `renderPixels`, `pageCount`, `isEncrypted`, each taking an AbortSignal), loading
  the engine into that worker. Its `withPdf` gives the engine itself, whose `pageText(pageIndex)`
  returns a page's lines of text with the box around each line (PDFium's text reader:
  `alloo_pdfrender_text`). PDF to text (`apps/web/src/tools/pdf-to-text/worker.ts`) uses it and
  works out paragraphs in `apps/web/src/lib/pdf-text.ts`. `pageWords(pageIndex)` (`alloo_pdfrender_words`) gives
  each word with its box in points from the top left corner of the page as shown, the height of its
  letters as a measure of the font size, its line and whether it is bold; `pagePictures(pageIndex)`
  (`alloo_pdfrender_pictures`) gives the boxes of the pictures drawn on the page.

## PDF to Word, Excel and PowerPoint

The three pages share `apps/web/src/tools/shared/PdfOffice.astro` and its client, and one worker,
`apps/web/src/workers/pdf-office.ts`. For each page the worker reads the words and picture boxes with the
page drawer; a page with no words of its own is drawn at 300 DPI and read with the text reader when the
user asks. `apps/web/src/lib/pdf-office.ts` groups the words into rows by height, splits rows at gaps
wider than about a letter's height, finds tables (two or more such rows together; columns where the pieces
overlap across rows), joins other rows into paragraphs and headings, and reads numbers (Indian and
international grouping, ₹, percentages). Pictures are cut from the page drawn at 150 DPI and saved as JPEG.
`apps/web/src/lib/ooxml.ts` writes the parts of the `.docx`, `.xlsx` or `.pptx` (content types,
relationships, properties, the document, sheets or slides with their master, layout and theme, and the
pictures), and the archive engine packs them (XML deflated, pictures stored). Text goes into sheets as
inline strings, so a cell that starts with "=" stays text.

Failures are `PdfRenderError` (`engines/pdfrender/js/errors.ts`) with a `code`:
`"password-needed"` (locked and no password given), `"wrong-password"`, `"damaged"`,
`"unsupported"` (a lock PDFium cannot open), `"too-large"`, `"no-memory"` or `"argument"`.
A trap inside PDFium is reported as `"damaged"` and the engine starts afresh on the next call.

Passwords (for example to print an e-Aadhaar or e-PAN without making an unlocked copy) are passed
straight to PDFium's `FPDF_LoadMemDocument64` for one call: no decrypted file is ever made. The
password is copied into engine memory only for that call and overwritten there before it is freed;
PDFium's own copy is overwritten when the document closes, which happens before the call returns.
It is never stored, cached, logged or put into an error message. Only a PDF opened without a
password stays open between calls (so page previews do not read the file again).

## Page marks, crop and pages per sheet

Four tools change pages with the page editor without touching what the pages already draw. Each page's
size as shown (its crop box, turned by its `/Rotate`) comes from `alloo_pdfedit_page_sizes`; the tools
work in those shown points, from the bottom left corner, and the engine maps them to each page's own
space whatever its rotation and crop box offset.

- **Marks** (Add watermark to PDF, Add page numbers): `alloo_pdfedit_stamp` takes see-through levels
  (graphics states with `/ca` and `/CA`), pictures (a JPEG kept as it is, or RGBA pixels whose clear
  parts become a soft mask) and page content per page. The content goes into a form XObject of its own
  (with a `/Matrix` from shown to page space), drawn after the page's own content, which is wrapped
  in `q`/`Q` and left as it is; the form's resources never mix with the page's, so marking a page
  twice is safe. Pages of the same shape with the same marks share one form, and pictures are stored
  once. Text in plain English letters uses the built-in Helvetica font (`apps/web/src/lib/pdf-stamp.ts`
  has its widths); other text, such as Hindi, is drawn as a picture with the device's fonts in the PDF
  worker (`apps/web/src/workers/pdf-marks.ts`). Layouts: `apps/web/src/lib/pdf-watermark.ts` (nine
  spots or tiled, reusing the image watermark's placement) and `apps/web/src/lib/pdf-page-numbers.ts`.
- **Crop PDF**: `alloo_pdfedit_crop` sets each chosen page's crop box and trim box (and its bleed and art
  boxes, when it has them). Nothing is removed; the page says so. `apps/web/src/lib/pdf-crop.ts` turns
  margins and the box drawn on the page drawer's preview into crop boxes.
- **Pages per sheet**: `alloo_pdfedit_n_up` makes each page a form XObject (qpdf's
  `getFormXObjectForPage`) and places it on new sheets with `placeFormXObject`, fitted and centred,
  with an optional line around it. Printed comments are drawn into the pages first; links, form fields,
  bookmarks and page labels are left out. `apps/web/src/lib/pdf-n-up.ts` picks the grid and whether the
  sheet turns sideways.

Each tool shows page 1 of its result (or the cropped page) drawn by the page drawer
(`apps/web/src/tools/shared/pdf-preview.ts`).

## Text reader

`engines/ocr` is Tesseract 5.5.6 and Leptonica 1.87.0 compiled to WebAssembly by `scripts/tesseract.mjs`
(sources fetched and checked by `scripts/fetch-tesseract.mjs`; one file at a time, cached in
`engines/ocr/build/obj-*`). Only the LSTM line reader (OEM 1) is built. C++ exceptions use WebAssembly
exception handling, as in `pdfedit`. Its C interface is `engines/ocr/src/alloo_ocr.h` and its wrapper
`engines/ocr/js/ocr.ts`: `init(languages, files)` ("eng", "hin" or "eng+hin"), then
`recognize({ width, height, channels, data }, { dpi, layout })` returns the words (text, box, confidence,
line, baseline) and the plain text; `hocr` gives hOCR. Every entry point checks its arguments and
catches exceptions; a failed internal check or a trap closes the reader, and the wrapper sets it up
again on the next call.

The language files (tessdata_fast `eng` and `hin`) are fetched by `scripts/fetch-ocr-models.mjs`,
checked, and served gzipped from `apps/web/public/models/ocr/` with `apps/web/src/generated/ocr-manifest.json`.
`apps/web/src/workers/ocr-engine.ts` loads the engine and the files a choice needs inside a worker,
only when reading starts. Files are kept in the Cache API (`alloo-ocr-<version>`) and checked with
SHA-256 before each use. Pages show the size first (`apps/web/src/lib/ocr-download.ts`).

OCR PDF (`apps/web/src/tools/ocr-pdf/worker.ts`) draws each page at 300 DPI with the page drawer in
the same worker, reads it, and builds invisible text for it (`textLayerContent` in `apps/web/src/lib/ocr.ts`:
render mode 3, each word stretched to its box). The page editor's `alloo_pdfedit_text_layer` adds that
text over the original pages without changing their content, using a Type0 font made from Tesseract's
glyphless font whose codes are UTF-16 and whose ToUnicode map gives them back, so English and Hindi copy
and search correctly. A locked PDF keeps its password.

## Person finder

In Remove image background, choose **Automatic for people** and press **Find the person**
to start ONNX Runtime Web with MODNet. The remove-background worker loads the person
finder from `apps/web/src/workers/person-finder.ts`. It imports the runtime module and
fetches the model and runtime WebAssembly from the same site.

When the Cache API is available, the worker keeps the model parts and runtime WebAssembly
in a versioned cache. At startup it checks the SHA-256 of each part, the joined model, and
the unpacked runtime WebAssembly. It discards a bad cache entry and tries the download.
It reuses the running session for later jobs in the same worker.

WebGPU needs half-precision shaders and WebAssembly's JavaScript promise integration.
If those are unavailable or WebGPU setup fails, the worker uses the WASM provider.

## Send files

`apps/web/src/tools/send-files/SendFiles.astro` and its `client.ts` handle pairing and
direct transfer in the browser. The pairing service is a Cloudflare Worker in
`services/signaling/src/index.ts`. See the deployment guide for the pairing setup and
security details.
[Send files deployment](DEPLOY.md#pairing-server-for-send-files-cloudflare-worker)

## Budgets

The page totals in `tests/performance/` count gzipped HTML, CSS, and JavaScript, including
static imports. The limits use multiples of 1,024 bytes.

- The homepage total is at most 15 KiB gzipped. The separate checks for CSS and JavaScript
  each allow at most 4 KiB gzipped, including inline code and directly linked assets.
- Compress image has a total limit of 25 KiB gzipped.
- The following pages have a total limit of 25 KiB gzipped and checks for WASM references
  in their HTML and scripts. Find file type, File checksum, Compare two files, Look inside
  a file, Split file, Join file parts, Zip files, Extract ZIP, Send files, Lock a file,
  Unlock a file, Images to PDF, OCR PDF, Image to text, Merge PDFs, Split PDF, Rotate PDF, Organize PDF pages, Flatten PDF, Save pictures from a PDF, Add watermark to PDF, Add page numbers, Crop PDF, Pages per sheet, PDF to images, PDF to text, PDF to Word, PDF to Excel, PDF to PowerPoint, Remove image background,
  and all Text and Everyday tools.

The homepage check looks for WASM references in the HTML and for WASM or worker references in
directly linked assets. The Everyday tests check for worker references and verify that the QR
engine is in a lazy chunk. ZIP, PDF, and background page tests also check for specific engine
symbols. The person finder test checks that the page has no initial model or runtime references.
The site ships no font files.

| Build asset | Limit |
| --- | --- |
| `binary` WASM | Less than 64 KiB raw |
| `archive` WASM | Less than 96 KiB raw |
| `pdf` WASM | Less than 32 KiB raw |
| `pdfedit` WASM | Less than 400 KiB gzipped |
| `ocr` WASM (Tesseract; loaded only when reading starts; checked in `tests/performance/ocr-budget.test.ts`) | Less than 1 MiB gzipped |
| `mask` WASM | Less than 64 KiB gzipped |
| `qr` WASM | At most 64 KiB raw |
| `image` WASM (checked in `tests/unit/jpeg-engine.test.ts`) | Less than 300 KiB gzipped |
| `pdfrender` WASM (PDFium; loaded only after a PDF is chosen; checked in `tests/unit/pdfrender-engine.test.ts`) | Less than 2.5 MiB gzipped |
| `media` WASM (FFmpeg; loaded only on Video to GIF and Trim audio, after a file is chosen) | About 1.5 MB gzipped |
| Each file in `apps/web/dist/models/` | At most 20 MiB as stored |

## Security

`apps/web/astro.config.mjs` sets the per-page Content Security Policy (CSP). Pages receive
it in a meta tag. The default connection policy is same-origin. The Send files route
adds its pairing endpoints in `apps/web/src/layouts/ToolPage.astro`. The base layout
adds hashes for its inline scripts. After the build, `apps/web/own-hashes.mjs` keeps only each
page's own style and script hashes, and fails the build if one is missing.

`apps/web/public/_headers` sets response headers for Cloudflare Pages. They include
`nosniff`, a no-referrer policy, restricted browser permissions, an opener policy,
and a ban on framing.

Check lengths and offsets before reading from untrusted files. For example,
`engines/binary/src/filetype.c` checks that each signature fits in the input before
comparing it. The binary allocator caps memory growth, and the archive worker passes a
budget to ZIP extraction.

## Tests and CI

- `tests/unit/` covers helpers, registry data, runtime and loader behavior, engine wrappers,
  and pairing logic. Run `pnpm build:wasm` first for tests that use local WASM.
  Run just this suite with `pnpm exec vitest run tests/unit`.
- `engines/*/tests/` exercises native engine code. Run `pnpm test:native` to compile and run it.
- `tests/performance/` checks the built site's budgets, page metadata, sitemap, and selected CSP
  rules. Run `pnpm build` before `pnpm test:budget`. The full `pnpm test` runs unit and performance tests.
- `tests/browser/` exercises the site and tools in desktop and mobile Chromium. Install Chromium
  with `npx playwright install chromium`, then build the site and run `pnpm test:e2e`.
  Playwright can start the site preview and local pairing service.

`.github/workflows/check.yml` runs on pull requests and pushes to `main`. It builds WebAssembly,
checks types, builds the static site, runs Vitest and native tests, and runs Playwright with two
workers.

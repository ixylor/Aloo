# Contributing to Alloo

## Setup

Use the toolchain and install commands in the [README](README.md#development).

## Ground rules

- Process user files locally in the browser. Keep the Send files pairing service limited
  to connection messages. Keep scripts and fonts on the site and leave out analytics.
- Use static Astro, native CSS, and vanilla TypeScript. Keep UI frameworks, UI kits, and CSS
  frameworks out of the site.
- Use MIT, BSD, Apache, ISC, or zlib licences for new npm dependencies. Record the name,
  licence, size, and reason in [Dependencies](docs/DEPENDENCIES.md).
- Write short, plain labels and error messages. Explain what a tool does in everyday words.
- Treat the existing tests in `tests/` and `engines/*/tests/` as the spec. Write new tests first
  for new behavior. Preserve existing tests. If a test seems wrong, raise the issue for review.
- Run heavy work in a browser worker using `packages/worker-runtime/src/index.ts`. Load engines
  on demand. Keep workers and engines off the homepage.
- Write C17 without undefined behavior. Check each length and offset before reading.
  Bound allocations and check for allocation failures. Compile project C code with
  `-Wall -Wextra -Werror`.

## Add a tool

1. Add the tool metadata to `packages/tool-registry/src/index.ts`. Choose an ID, category,
   inputs, outputs, search terms, and related tools. The route is `/<id>`. Leave the ID
   out of the available list while the tool is planned.
2. Add tests in `tests/unit/` for the tool logic, `tests/browser/` for the page and its user
   flow, and `tests/performance/` for its initial page load and lazy loading.
3. Put the Astro view and `client.ts` in `apps/web/src/tools/<id>/`. Use
   `apps/web/src/workers/` for shared workers or a `worker.ts` beside the client for a
   tool-specific worker. Put shared helpers in `apps/web/src/lib/`.
4. Put tool-specific limits copy in `limits` in `apps/web/src/layouts/ToolPage.astro`. The shared
   tool layout supplies the image default.
5. When the tool works, add the ID to the available list in
   `packages/tool-registry/src/index.ts` and create `apps/web/src/pages/<id>.astro` (copy another
   tool's page file and change the ID and the import). Add the ID to the `built`
   list in `tests/unit/registry.test.ts` to match. Run the checks below and add the tool to
   the README.

## Add an engine

1. Add native cases under `engines/<name>/tests/` and wrapper cases under `tests/unit/`.
   Cover malformed input and bounds as well as valid input.
2. Put C17 sources and headers under `engines/<name>/src/`. For the freestanding target,
   supply any C library functions the engine needs. If the wrapper needs dynamic buffers,
   export `alloo_alloc` and `alloo_free` and document who owns each buffer.
3. Add a TypeScript wrapper under `engines/<name>/js/`. Use it from a worker and load the WASM
   on demand through `packages/engine-loader/src/index.ts`. Use the URL in the WASM manifest.
   Pass the task signal to the loader and check it between chunks of work.
4. `scripts/zig.mjs` discovers C sources in `engines/<name>/src/`.
   `scripts/build-wasm.mjs` builds and publishes the WASM.
   `scripts/build-native.mjs` compiles the engine with each C test in `engines/<name>/tests/`.
   Wire any special compiler flags, exports, or source dependencies into those build scripts.
5. Add a WASM budget in `tests/performance/` and verify lazy loading from the tool page.
   Update the engine table in [Architecture](docs/ARCHITECTURE.md#engines) and record any
   new third-party code in [Dependencies](docs/DEPENDENCIES.md).

## Before opening a pull request

Run these from the repository root after installing dependencies and Chromium.

```sh
pnpm build
pnpm typecheck
pnpm test
pnpm test:native
pnpm test:e2e
```

`pnpm test` includes the budget suite. Use `pnpm test:budget` after a build to run that
suite on its own. On a small machine, run heavy suites one at a time. Use
`npx playwright test --workers 1` in place of `pnpm test:e2e` to run browser tests with one
worker.

Keep commits small and use plain commit messages. For a feature or fix, add a short entry
to [Changelog](docs/CHANGELOG.md) with what changed and what remains unfinished.

## Report a bug

Open an issue with the tool name, browser and operating system, steps to reproduce the
problem, what you expected, and what happened. Include the exact error message if you
saw one. If a file helps reproduce the issue, use a small sample you can share publicly.

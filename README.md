# Alloo

**All your tools. One place.**

Alloo is a free, open-source collection of everyday file tools that run entirely in your
browser: compress a photo to an exact size, resize it for a form, check a file's real type,
verify a checksum, encrypt a file, format JSON, make a QR code, and more.

- **Private by design.** Files are processed on your device. Nothing is uploaded.
- **Fast.** Static pages, no framework runtime, engines load only when a tool needs them.
- **Low-level where it matters.** Binary processing engines are written in C17 and compiled
  to WebAssembly; simple things use plain browser APIs.

## Development

Requirements are Node 22+, pnpm 10, Zig 0.17.1, and `tar`. The first engine build downloads the pinned MozJPEG source. [Zig downloads](https://ziglang.org/download/)

```sh
pnpm install
pnpm build:wasm      # C engines -> WebAssembly
pnpm dev             # http://localhost:4321
pnpm test            # unit tests
pnpm test:native     # C engine tests, compiled natively
pnpm test:e2e        # browser tests (Playwright)
```

## License

MIT

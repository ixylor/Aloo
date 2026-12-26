# Dependencies

The foundation adds no npm dependencies. Package sizes below are measured installed sizes, excluding their dependencies.

- `astro` 6.4.8 (MIT, 2,789 KiB) builds the static site.
- `@astrojs/sitemap` 3.7.8 (MIT, 34 KiB) builds the site's sitemap.
- `@playwright/test` 1.66.1 (Apache-2.0, 32 KiB) runs the browser tests.
- `@types/node` 26.6.12 (MIT, 2,526 KiB) supplies types for Node.js APIs in tests and configuration.
- `typescript` 7.1.2 (Apache-2.0, 4,196 KiB) checks the project types.
- `vitest` 5.1.2 (MIT, 2,844 KiB) runs the unit and performance tests.

- Zig (MIT), an external build tool. Compiles the binary, image and QR engines to native code and WebAssembly.

- `fflate` 0.8.2 (MIT, 755 KiB installed, 4.4 KB gzipped browser chunk) packages image downloads as a ZIP in the worker. It loads on demand when the user requests the archive.

- MozJPEG 4.1.5 (IJG, BSD-3-Clause, zlib, 2,313,651-byte source archive) supplies the optional JPEG encoder and decoder. This software is based in part on the work of the Independent JPEG Group. [License texts](../engines/image/LICENSE-mozjpeg.txt)
- QR Code generator library 1.8.0, C version, by Project Nayuki (MIT, two files, 59,637 bytes of source) makes the QR codes, compiled to a 15.8 KiB WebAssembly file that loads on the QR code page when the user first types. It is copied unchanged into `engines/qr/third_party/qrcodegen` with its license, rather than fetched at build time like MozJPEG, because it is two small, stable files: keeping them in the repository makes builds work offline and lets reviewers read every line that ships. Source: tag v1.8.0 of github.com/nayuki/QR-Code-generator (`c/qrcodegen.c` SHA-256 300eff07ee25baaa7578f20284411638154716379437391e7e689c0e6ce81403, `c/qrcodegen.h` e82df4bff37d18b5863b9e7486fe6bda1b6cda8c3b9ecebfec473907265cb589). [License](../engines/qr/third_party/qrcodegen/LICENSE)

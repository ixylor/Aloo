# Dependencies

The foundation adds no npm dependencies. Package sizes below are measured installed sizes, excluding their dependencies.

- `astro` 6.4.8 (MIT, 2,789 KiB) builds the static site.
- `@astrojs/sitemap` 3.7.8 (MIT, 34 KiB) builds the site's sitemap.
- `@playwright/test` 1.66.1 (Apache-2.0, 32 KiB) runs the browser tests.
- `@types/node` 26.6.12 (MIT, 2,526 KiB) supplies types for Node.js APIs in tests and configuration.
- `typescript` 7.1.2 (Apache-2.0, 4,196 KiB) checks the project types.
- `vitest` 5.1.2 (MIT, 2,844 KiB) runs the unit and performance tests.

- Zig (MIT), an external build tool. Compiles the binary, image, QR and archive engines to native code and WebAssembly.

- MozJPEG 4.1.5 (IJG, BSD-3-Clause, zlib, 2,313,651-byte source archive) supplies the optional JPEG encoder and decoder. This software is based in part on the work of the Independent JPEG Group. [License texts](../engines/image/LICENSE-mozjpeg.txt)
- QR Code generator library 1.8.0, C version, by Project Nayuki (MIT, two files, 59,637 bytes of source) makes the QR codes, compiled to a 15.8 KiB WebAssembly file that loads on the QR code page when the user first types. It is copied unchanged into `engines/qr/third_party/qrcodegen` with its license, rather than fetched at build time like MozJPEG, because it is two small, stable files: keeping them in the repository makes builds work offline and lets reviewers read every line that ships. Source: tag v1.8.0 of github.com/nayuki/QR-Code-generator (`c/qrcodegen.c` SHA-256 300eff07ee25baaa7578f20284411638154716379437391e7e689c0e6ce81403, `c/qrcodegen.h` e82df4bff37d18b5863b9e7486fe6bda1b6cda8c3b9ecebfec473907265cb589). [License](../engines/qr/third_party/qrcodegen/LICENSE)
- miniz 3.0.2 by Rich Geldreich (MIT, five files, 130,016 bytes of source), deflate and inflate only, does the compressing and uncompressing for Zip files, Extract ZIP and the image tools’ “Download all as ZIP”. The ZIP format itself (directories, names, safety checks) is Alloo’s own C code in `engines/archive/src`; miniz’s own ZIP, zlib and stdio parts are not included, and a small stand-in `miniz.h` in `engines/archive/config/include` leaves them out. Compiled with the rest of the archive engine to a 45 KiB WebAssembly file that loads only when a ZIP is opened or made. Copied unchanged into `engines/archive/third_party/miniz` with its license, for the same reasons as the QR library. Source: tag 3.0.2 of github.com/richgel999/miniz (`miniz_common.h` SHA-256 8b60e76e726dfcf41a338c3a4c54c70038041a21e6314aa54fd3b7f729ea3412, `miniz_tdef.c` 69a1d22a01e698286a7d2a8df90884aa33b4f073e080749e1fce76c5117a5a29, `miniz_tdef.h` 12b09b189c27aa7d0b0ebe0be2f3021a3bab26fe7b19e9b3b6f5c4df7c21e9df, `miniz_tinfl.c` 9b7edc1fab708166e10f5e90a618a91c95a91496c4692e38160fdae810c1149a, `miniz_tinfl.h` 040aad2d9ca23c487652c150277d950be12e72c5453ae1f7c6713ed2efd16b4e). [License](../engines/archive/third_party/miniz/LICENSE)

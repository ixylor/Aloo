# Changelog


## Foundation

- Added the tool registry, on-demand engine loader, worker task runtime, shared browser helpers, and photo and signature presets.
- Added the binary engine, native and WebAssembly builds, and a CRC32 benchmark that checks all three implementations against the same input.
- Passed 83 foundation unit tests and the native binary suite. The homepage, tool pages, and site-wide browser and performance checks come next.

## Website shell and image compression

- Added the static homepage, tool search, frequently used links, file handoff, and a 404 page.
- Shipped Compress image with local batch processing, target sizes, individual downloads, and ZIP downloads. Other tools are listed as coming soon. Category pages are deferred.
- Hardened worker error handling, CSV conversion, the encrypted file header, and the binary engine wrapper.
- Measured 6.6 KB gzipped for the homepage and 7.4 KB gzipped for Compress image before adding a file. Homepage CSS measured 1.7 KB gzipped.

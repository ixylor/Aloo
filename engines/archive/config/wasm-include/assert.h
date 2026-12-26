/* Minimal headers for the freestanding WebAssembly build of the archive engine. */
#ifndef ALLOO_ARCHIVE_ASSERT_H
#define ALLOO_ARCHIVE_ASSERT_H
#define assert(condition) ((condition) ? (void)0 : __builtin_trap())
#endif

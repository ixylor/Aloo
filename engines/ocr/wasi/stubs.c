/* Linked into the WebAssembly build only (see config/wasi-compat.h). WASI has no process
   clocks, temporary files or shell; the engine never times itself, writes files or runs
   commands, so these report failure. */
#define _WASI_EMULATED_PROCESS_CLOCKS 1
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>

int mkstemp(char *pattern);
FILE *tmpfile(void);
int system(const char *command);

int getrusage(int who, struct rusage *usage) {
  (void)who;
  if (usage) memset(usage, 0, sizeof *usage);
  return 0;
}

int mkstemp(char *pattern) {
  (void)pattern;
  errno = ENOSYS;
  return -1;
}

FILE *tmpfile(void) {
  errno = ENOSYS;
  return NULL;
}

int system(const char *command) {
  (void)command;
  errno = ENOSYS;
  return -1;
}

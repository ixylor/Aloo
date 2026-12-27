// Downloads used by the engine build. Networks fail now and then, so retry a few times with a
// growing pause, and always say which address failed. Callers still check the SHA-256.
export async function download(url, { timeoutMs = 300_000, tries = 4 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (response.ok) return response;
      lastError = new Error(`HTTP ${response.status}`);
      if (response.status < 500 && response.status !== 429) break; // not worth retrying
    } catch (error) {
      lastError = error;
    }
    if (attempt < tries) {
      const wait = 2000 * 2 ** (attempt - 1);
      console.warn(`Download of ${url} failed (${lastError?.message ?? lastError}); trying again in ${wait / 1000} s…`);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  throw new Error(`Could not download ${url} after ${tries} tries: ${lastError?.message ?? lastError}`);
}

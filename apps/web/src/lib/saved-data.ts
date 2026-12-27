export const handoffKey = "alloo:handoff";

async function handoff<T>(action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(handoffKey, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("files", "readwrite");
      const request = action(tx.objectStore("files"));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const privateFileRoute = (route: string) => route === "/id-card-print" || route === "/redact-pdf";

export function saveFile(route: string, file: File, from?: string) {
  if (privateFileRoute(route)) return Promise.resolve();
  return handoff((store) => store.put({ route, file, from }, handoffKey));
}

export async function takeFile(route: string): Promise<File | undefined> {
  let picked: { file: File; from?: string } | undefined;
  await handoff((store) => {
    const request = store.get(handoffKey);
    request.onsuccess = () => {
      if (request.result?.route === route && !privateFileRoute(route)) picked = request.result;
      if (request.result) store.delete(handoffKey);
    };
    return request;
  });
  if (picked && document.querySelector(".file-work")) {
    document.dispatchEvent(new CustomEvent("alloo:file-selection", { detail: { files: [picked.file], from: picked.from ?? "the homepage" } }));
  }
  return picked?.file;
}

export async function clearSavedData() {
  for (const key of Object.keys(localStorage)) if (key.startsWith("alloo:")) localStorage.removeItem(key);
  const databases = indexedDB.databases ? await indexedDB.databases() : [{ name: handoffKey }];
  const deletions = databases.flatMap(({ name }) => {
    if (!name?.startsWith("alloo:")) return [];
    return [new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("A tab is still using the saved data."));
    })];
  });
  if ("caches" in window) {
    for (const key of await caches.keys()) if (/^alloo[:-]/.test(key)) deletions.push(caches.delete(key).then(() => {}));
  }
  await Promise.all(deletions);
}
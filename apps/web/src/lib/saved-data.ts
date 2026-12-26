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

export function saveFile(route: string, file: File) {
  return handoff((store) => store.put({ route, file }, handoffKey));
}

export async function takeFile(route: string): Promise<File | undefined> {
  let file: File | undefined;
  await handoff((store) => {
    const request = store.get(handoffKey);
    request.onsuccess = () => {
      if (request.result?.route === route) {
        file = request.result.file;
        store.delete(handoffKey);
      }
    };
    return request;
  });
  return file;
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
    for (const key of await caches.keys()) if (key.startsWith("alloo:")) deletions.push(caches.delete(key).then(() => {}));
  }
  await Promise.all(deletions);
}
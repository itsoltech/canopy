import { isNumber } from "#lib/shared/json.ts";

const storeName = "reviews";

/** Just a timestamp per gateway in this device profile. No titles, previews or conversation IDs. */
function openReviews(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("canopy-thread-reviews", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Read the last explicit review. On save, compare and advance in one transaction
 * so an older window finishing later cannot move the next start time back. */
export async function reviewTime(scope: string, through?: number): Promise<number | undefined> {
  const database = await openReviews();

  try {
    return await new Promise<number | undefined>((resolve, reject) => {
      const transaction = database.transaction(storeName, through === undefined ? "readonly" : "readwrite");
      const store = transaction.objectStore(storeName);
      const request = store.get(scope);
      let result: number | undefined;

      request.onsuccess = () => {
        const saved: unknown = request.result;

        if (isNumber(saved) && Number.isSafeInteger(saved) && saved > 0 && saved <= 253402300799999) result = saved;

        if (through !== undefined && (!result || through > result)) {
          store.put(through, scope);
          result = through;
        }
      };

      transaction.onabort = () => reject(transaction.error);
      transaction.oncomplete = () => resolve(result);
    });
  } finally {
    database.close();
  }
}

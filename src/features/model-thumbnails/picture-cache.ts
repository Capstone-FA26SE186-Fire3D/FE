/** Pictures drawn from the organization's private IFC models. They stay in this browser and are dropped at sign-out. */
const CACHE = "fire3d-model-pictures";
const urls = new Map<string, Promise<string>>();

const request = (key: string) => `/model-pictures/${encodeURIComponent(key)}`;

/** Object URL of a picture: from memory, then from this browser's cache, then drawn by `draw`. A failure is not remembered. */
export function cachedPicture(key: string, draw: () => Promise<Blob>): Promise<string> {
  let url = urls.get(key);
  if (!url) {
    url = (async () => {
      const store = await openStore();
      const saved = await store?.match(request(key)).catch(() => undefined);
      const picture = saved ? await saved.blob() : await draw();
      // Signed out while drawing: the picture must not outlive the session.
      if (!urls.has(key)) throw new Error("Phiên làm việc đã kết thúc.");
      if (!saved) await store?.put(request(key), new Response(picture)).catch(() => undefined);
      return URL.createObjectURL(picture);
    })();
    urls.set(key, url);
    url.catch(() => { if (urls.get(key) === url) urls.delete(key); });
  }
  return url;
}

/** Private windows and plain http have no cache storage: the picture is then drawn again on the next visit. */
async function openStore(): Promise<Cache | null> {
  try { return "caches" in window ? await caches.open(CACHE) : null; } catch { return null; }
}

export function forgetModelPictures() {
  for (const url of urls.values()) url.then(URL.revokeObjectURL, () => undefined);
  urls.clear();
  if (typeof window !== "undefined" && "caches" in window) void caches.delete(CACHE).catch(() => undefined);
}

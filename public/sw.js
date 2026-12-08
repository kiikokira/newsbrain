/* NewsBrain Service Worker: 保存済み画面のキャッシュのみ。
 * オフラインでAI分析できると偽らない。AI系APIはキャッシュしない。 */
const CACHE = "newsbrain-v1";
const APP_SHELL = ["/", "/library", "/map", "/review", "/manifest.webmanifest"];

self.addEventListener("install", (event) => {
  const e = event as unknown as { waitUntil: (p: Promise<unknown>) => void };
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(APP_SHELL)).catch(() => undefined),
  );
  (self as unknown as { skipWaiting: () => void }).skipWaiting();
});

self.addEventListener("activate", (event) => {
  const e = event as unknown as { waitUntil: (p: Promise<unknown>) => void };
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .catch(() => undefined),
  );
});

self.addEventListener("fetch", (event) => {
  const e = event as unknown as { request: Request; respondWith: (r: Promise<Response>) => void };
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  // AI・記事取得・Ollama系は絶対にキャッシュしない。
  if (url.pathname.startsWith("/api/")) return;
  e.respondWith(
    caches.match(e.request).then((hit) => {
      return (
        hit ??
        fetch(e.request)
          .then((res) => {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => undefined);
            return res;
          })
          .catch(() => caches.match("/"))
      ) as Promise<Response>;
    }),
  );
});

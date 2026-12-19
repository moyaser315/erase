// Serves files of the app's own private storage (OPFS) to the analysis worker at /erase-files/<path>.
// The model is downloaded into OPFS once; transformers.js reads it through this URL. It never touches the network,
// answers GET and HEAD only, and refuses anything that is not a plain relative path.
const PREFIX = "/erase-files/";
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._ -]{0,119}$/;
const TYPES = { json: "application/json", onnx: "application/octet-stream", js: "text/javascript", txt: "text/plain" };

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

async function serve(request, relative) {
  const segments = relative.split("/").map(decodeURIComponent);
  if (segments.length === 0 || !segments.every((s) => SEGMENT.test(s) && !s.endsWith("."))) {
    return new Response("bad path", { status: 400 });
  }
  try {
    let dir = await navigator.storage.getDirectory();
    const name = segments.pop();
    for (const segment of segments) dir = await dir.getDirectoryHandle(segment);
    const file = await (await dir.getFileHandle(name)).getFile();
    const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
    const headers = {
      "Content-Type": TYPES[extension] ?? "application/octet-stream",
      "Content-Length": String(file.size),
      "Cross-Origin-Resource-Policy": "same-origin",
      "Cache-Control": "no-store",
    };
    return new Response(request.method === "HEAD" ? null : file.stream(), { status: 200, headers });
  } catch {
    return new Response("not found", { status: 404, headers: { "Cross-Origin-Resource-Policy": "same-origin" } });
  }
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(PREFIX)) return;
  if (event.request.method !== "GET" && event.request.method !== "HEAD") {
    event.respondWith(new Response("method not allowed", { status: 405 }));
    return;
  }
  event.respondWith(serve(event.request, url.pathname.slice(PREFIX.length)));
});

// POTD's wrapper around the TikZJax worker (run-tex.js). Runs TeX on diagram code written by users,
// so it is locked down before TikZJax loads:
//  - network access only to this folder (TeX's files); everything else is refused,
//  - no XMLHttpRequest, WebSocket, EventSource or nested workers,
//  - no loading of further scripts after run-tex.js.
// The page also stops this worker if a diagram takes too long, and cleans the SVG it returns.
"use strict";
(() => {
  const base = new URL("./", self.location.href);
  const realFetch = self.fetch.bind(self);
  const guardedFetch = (input, init) => {
    let url;
    try {
      url = new URL(typeof input === "string" ? input : input.url, base);
    } catch {
      return Promise.reject(new TypeError("Blocked"));
    }
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname) || url.pathname.includes("..")) {
      return Promise.reject(new TypeError("Blocked"));
    }
    const req = realFetch(url.href, { method: "GET", credentials: "omit", cache: "force-cache", signal: init && init.signal });
    if (!url.pathname.endsWith(".gz")) return req;
    // TikZJax inflates its .gz files itself. Some hosts send them with "Content-Encoding: gzip", so the
    // browser has already unpacked them; pack them again in that case so TikZJax gets what it expects.
    return req.then(async (res) => {
      if (!res.ok) return res;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) return new Response(bytes);
      const packed = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
      return new Response(await new Response(packed).arrayBuffer());
    });
  };
  Object.defineProperty(self, "fetch", { value: guardedFetch, writable: false, configurable: false });
  for (const name of ["XMLHttpRequest", "WebSocket", "EventSource", "WebTransport", "Worker", "SharedWorker", "BroadcastChannel"]) {
    try {
      Object.defineProperty(self, name, { value: undefined, writable: false, configurable: false });
    } catch {
      /* not present in this browser */
    }
  }
  self.importScripts("run-tex.js");
  Object.defineProperty(self, "importScripts", {
    value: () => {
      throw new Error("Blocked");
    },
    writable: false,
    configurable: false,
  });
})();

// Lets browsers offer "Install app", and receives posts shared to the installed app from the phone's
// Share menu. Everything else still loads fresh from the network.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method === "POST" && u.origin === location.origin && u.pathname === "/share-target") e.respondWith(takeShare(e.request));
});

// Keep what was shared (pictures, link, text) until the app opens and picks it up.
async function takeShare(req) {
  try {
    const form = await req.formData();
    const files = form.getAll("media").filter(f => f && typeof f === "object" && f.size > 0).slice(0, 20);
    await caches.delete("saved-share");
    const c = await caches.open("saved-share");
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      await c.put("/__share/file/" + i, new Response(f, { headers: { "content-type": f.type || "application/octet-stream", "x-name": encodeURIComponent(f.name || "shared") } }));
    }
    const str = k => String(form.get(k) || "").slice(0, 4000);
    await c.put("/__share/meta", new Response(JSON.stringify({ title: str("title"), text: str("text"), url: str("url"), files: files.length }), { headers: { "content-type": "application/json" } }));
  } catch (e) {}
  return Response.redirect("/?shared=1", 303);
}

// The phone's Share menu posts here. Normally the app's service worker catches it first; if it
// isn't running yet, send the person into the app instead of showing an error.
export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.writeHead(303, { Location: "/?shared=missed" });
  res.end();
}

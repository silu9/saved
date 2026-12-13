// Opens a public Instagram post for Saved and returns its picture, caption and account, so a shared
// or pasted link can be sorted like a screenshot. Private posts, or times Instagram turns the request
// away, come back as { code: "unreadable" } and the app keeps the link to sort later.
const PER_HOUR = 60;                                  // per visitor, best effort
const MAX_IMAGE = 4_000_000;                          // bytes
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const BOT_UA = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";
const seen = new Map();

function overLimit(ip) {
  const now = Date.now(), hour = 3_600_000;
  const list = (seen.get(ip) || []).filter(t => now - t < hour);
  if (list.length >= PER_HOUR) { seen.set(ip, list); return true; }
  list.push(now); seen.set(ip, list);
  if (seen.size > 5000) seen.clear();
  return false;
}

const isInsta = host => /(^|\.)instagram\.com$|(^|\.)instagr\.am$/i.test(host);
const isCdn = host => /(^|\.)cdninstagram\.com$|(^|\.)fbcdn\.net$/i.test(host);

function decode(s) {
  return String(s || "")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
const meta = (html, prop) => {
  const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`, "i"))
    || html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, "i"));
  return m ? decode(m[1]) : "";
};

async function get(url, ua, ms = 8000) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fetch(url, { headers: { "user-agent": ua, "accept-language": "en-US,en;q=0.9", accept: "text/html,image/*;q=0.9,*/*;q=0.8" }, redirect: "follow", signal: ctrl.signal }); }
  finally { clearTimeout(t); }
}

// The post's own page and its public "embed" page both carry the picture and caption.
async function readPost(kind, code) {
  const out = { image: "", caption: "", author: "" };
  try {
    const r = await get(`https://www.instagram.com/${kind}/${code}/embed/captioned/`, UA);
    if (r.ok) {
      const html = await r.text();
      const img = html.match(/<img[^>]+class="[^"]*EmbeddedMediaImage[^"]*"[^>]*>/i)?.[0] || "";
      out.image = decode(img.match(/\ssrc="([^"]+)"/i)?.[1] || "");
      const cap = html.match(/<div class="Caption">([\s\S]*?)<div class="CaptionComments">/i)?.[1] || "";
      out.caption = decode(cap.replace(/<a[^>]+class="CaptionUsername"[^>]*>[\s\S]*?<\/a>/i, ""));
      out.author = decode(html.match(/class="UsernameText"[^>]*>([^<]+)</i)?.[1] || "");
      if (!out.caption) out.caption = decode(img.match(/\salt="([^"]*)"/i)?.[1] || "");
    }
  } catch {}
  if (!out.image || !out.caption) {
    try {
      const r = await get(`https://www.instagram.com/${kind}/${code}/`, BOT_UA);
      if (r.ok) {
        const html = await r.text();
        out.image ||= meta(html, "og:image");
        const desc = meta(html, "og:description") || meta(html, "description");
        // og:description reads like: 1,234 likes, 56 comments - name on June 1, 2026: "caption"
        const q = desc.match(/:\s*["“]([\s\S]+)["”]\.?\s*$/);
        out.caption ||= q ? q[1] : desc;
        out.author ||= desc.match(/-\s*([\w.]+)\s+on\s/)?.[1] || meta(html, "og:title").match(/\(@([\w.]+)\)/)?.[1] || "";
      }
    } catch {}
  }
  return out;
}

async function fetchImage(src) {
  try {
    const u = new URL(src);
    if (u.protocol !== "https:" || !isCdn(u.hostname)) return null;
    const r = await get(u.href, UA);
    if (!r.ok) return null;
    const type = (r.headers.get("content-type") || "").split(";")[0].trim();
    if (!/^image\/(jpeg|png|webp)$/.test(type)) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > MAX_IMAGE) return null;
    return { media_type: type, data: buf.toString("base64") };
  } catch { return null; }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") return res.status(405).json({ code: "method_not_allowed" });
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (overLimit(ip)) return res.status(429).json({ code: "rate_limited" });

  let u;
  try { u = new URL(String(req.query.url || "")); } catch { return res.status(400).json({ code: "invalid_argument" }); }
  if (u.protocol !== "https:" && u.protocol !== "http:") return res.status(400).json({ code: "invalid_argument" });
  if (!isInsta(u.hostname)) return res.status(422).json({ code: "not_instagram" });

  // Newer share links (instagram.com/share/...) redirect to the post; follow them to find it.
  let path = u.pathname;
  if (!/\/(p|reel|reels|tv)\/[\w-]+/.test(path)) {
    try { const r = await get("https://www.instagram.com" + path, BOT_UA); const f = new URL(r.url); if (isInsta(f.hostname)) path = f.pathname; } catch {}
  }
  const m = path.match(/\/(p|reels?|tv)\/([\w-]+)/);
  if (!m) return res.status(422).json({ code: "unreadable" });
  const kind = m[1] === "reels" ? "reel" : m[1], code = m[2];

  const post = await readPost(kind, code);
  const image = post.image ? await fetchImage(post.image) : null;
  if (!image && !post.caption) return res.status(422).json({ code: "unreadable" });
  return res.status(200).json({ image, caption: post.caption.slice(0, 4000), author: post.author.slice(0, 60) });
}

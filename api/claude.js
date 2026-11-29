// Saved's only server piece: passes a prompt (and up to one screenshot) to Claude using the
// site owner's API key, which lives in the ANTHROPIC_API_KEY setting on Vercel, never in the page.
import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic();
const MODEL = "claude-opus-5-5";
const PER_HOUR = Number(process.env.SAVED_LIMIT_PER_HOUR || 40);   // per visitor, best effort
const MAX_PROMPT = 40_000;                                          // characters
const MAX_IMAGE = 3_500_000;                                        // base64 characters (~2.6 MB)
const TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const seen = new Map();                                             // ip -> [timestamps]

function overLimit(ip) {
  const now = Date.now(), hour = 3_600_000;
  const list = (seen.get(ip) || []).filter(t => now - t < hour);
  if (list.length >= PER_HOUR) { seen.set(ip, list); return true; }
  list.push(now); seen.set(ip, list);
  if (seen.size > 5000) seen.clear();
  return false;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  // GET is a health check: says whether the Claude key is set, without revealing it.
  if (req.method === "GET") return res.status(200).json({ ok: true, configured: !!process.env.ANTHROPIC_API_KEY, model: MODEL });
  if (req.method !== "POST") return res.status(405).json({ code: "method_not_allowed" });
  const host = req.headers.host || "";
  const origin = req.headers.origin || "";
  if (origin && new URL(origin).host !== host) return res.status(403).json({ code: "forbidden" });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ code: "not_configured", message: "The site owner still needs to add a Claude API key." });

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (overLimit(ip)) return res.status(429).json({ code: "daily_limit", message: "You've used Saved a lot this hour. Try again a little later." });

  const { prompt, image } = req.body || {};
  if (typeof prompt !== "string" || !prompt.trim() || prompt.length > MAX_PROMPT) return res.status(400).json({ code: "invalid_argument" });
  const content = [];
  if (image) {
    if (!TYPES.has(image.media_type) || typeof image.data !== "string" || image.data.length > MAX_IMAGE) return res.status(400).json({ code: "invalid_argument" });
    content.push({ type: "image", source: { type: "base64", media_type: image.media_type, data: image.data } });
  }
  content.push({ type: "text", text: prompt });

  try {
    const msg = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [{ role: "user", content }],
    });
    if (msg.stop_reason === "refusal") return res.status(422).json({ code: "refused", message: "Claude couldn't help with that one." });
    const text = msg.content.filter(b => b.type === "text").map(b => b.text).join("");
    return res.status(200).json({ text, truncated: msg.stop_reason === "max_tokens" });
  } catch (err) {
    console.error(err);
    if (err instanceof Anthropic.RateLimitError) return res.status(429).json({ code: "rate_limited" });
    if (err instanceof Anthropic.AuthenticationError) return res.status(503).json({ code: "not_configured", message: "The site's Claude API key isn't working." });
    if (err instanceof Anthropic.BadRequestError) return res.status(400).json({ code: "invalid_argument" });
    if (err instanceof Anthropic.APIError) return res.status(502).json({ code: "upstream_error" });
    return res.status(500).json({ code: "server_error" });
  }
}

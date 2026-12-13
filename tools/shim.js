<script>
/* Website build: stands in for the Claude app features Saved uses.
   - sample: sends the prompt (and a downsized screenshot) to /api/claude
   - dictation: the browser's own speech recognition, where available
   - db, user, desktop: not used, so each visitor's library lives in this browser */
(() => {
  const toJpeg = async blob => {
    let bmp; try { bmp = await createImageBitmap(blob); } catch { return null; }
    const max = 1568, s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL("image/jpeg", 0.85);
    return { media_type: "image/jpeg", data: url.slice(url.indexOf(",") + 1) };
  };
  const ask = async (input, opts = {}) => {
    const prompt = typeof input === "string" ? input : (input || []).filter(m => m.role === "user").map(m => m.content).join("\n\n");
    const image = opts.images && opts.images[0] ? await toJpeg(opts.images[0]) : null;
    if (opts.images && opts.images[0] && !image) throw { code: "invalid_argument", message: "Couldn't read that image." };
    let r;
    try { r = await fetch("/api/claude", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt, image }), signal: opts.signal }); }
    catch (e) { throw { code: "network", message: "No connection. Check your internet and try again." }; }
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw { code: out.code === "daily_limit" ? "rate_limited" : out.code || "server_error", message: out.message || "Something went wrong." };
    if (opts.onText) try { opts.onText({ text: out.text, delta: out.text }); } catch {}
    return { text: out.text || "", truncated: !!out.truncated };
  };
  const sample = (input, opts) => ask(input, opts);
  sample.json = async (input, opts) => {
    const { text } = await ask(input, opts);
    const t = text.replace(/^[\s\S]*?```(?:json)?\s*/i, m => m.includes("```") ? "" : m).replace(/```[\s\S]*$/, "").trim();
    const a = t.search(/[\[{]/), b = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
    try { return JSON.parse(a >= 0 && b > a ? t.slice(a, b + 1) : t); } catch { throw { code: "invalid_json", text }; }
  };
  sample.limits = async () => ({ images: true });

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const makeDictation = () => {
    if (!SR) return null;
    const fns = { partial: [], final: [], state: [] };
    let rec = null, stopping = null;
    const emit = (k, v) => fns[k].forEach(f => { try { f(v); } catch {} });
    return {
      onPartial: f => fns.partial.push(f), onFinal: f => fns.final.push(f), onState: f => fns.state.push(f),
      start() {
        return new Promise((res, rej) => {
          rec = new SR(); rec.continuous = true; rec.interimResults = true; rec.lang = navigator.language || "en-US";
          rec.onstart = () => { emit("state", { state: "listening" }); res(); };
          rec.onresult = e => { let interim = ""; for (let i = e.resultIndex; i < e.results.length; i++) { const r = e.results[i]; if (r.isFinal) emit("final", { text: r[0].transcript.trim() }); else interim += r[0].transcript; } if (interim) emit("partial", { text: interim.trim() }); };
          rec.onerror = e => { const code = e.error === "not-allowed" || e.error === "service-not-allowed" ? "not_granted" : "dismissed"; rej({ code }); };
          rec.onend = () => { emit("state", { state: "idle", reason: stopping ? "viewer_stopped" : "stopped" }); stopping && stopping(); stopping = null; rec = null; };
          try { rec.start(); } catch (e) { rej({ code: "dismissed" }); }
        });
      },
      stop() { return new Promise(res => { if (!rec) return res(); stopping = res; rec.stop(); }); },
    };
  };
  const dictation = makeDictation();
  const user = { id: async () => "local", me: async () => ({ id: "local", name: "", avatarUrl: "" }), isOwner: async () => false, canEdit: async () => false };
  // feedback: sent straight to Silu's inbox through FormSubmit (formsubmit.co)
  const feedback = {
    async send({ to, subject, kind, from, message }) {
      const r = await fetch("https://formsubmit.co/ajax/" + encodeURIComponent(to), {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ _subject: subject, _template: "box", _captcha: "false", Type: kind, From: from || "Someone using Saved", Feedback: message }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || String(j.success) !== "true") throw new Error(j.message || "Could not send");
      return j;
    },
  };
  // link: opens a public post through /api/link and returns its picture, caption and account
  const link = {
    async read(url) {
      const r = await fetch("/api/link?url=" + encodeURIComponent(url));
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw { code: j.code || "link_failed" };
      let image = null;
      if (j.image && j.image.data) {
        const bin = atob(j.image.data), a = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
        image = new Blob([a], { type: j.image.media_type || "image/jpeg" });
      }
      return { image, caption: j.caption || "", author: j.author || "" };
    },
  };
  // share: what the phone's Share menu handed to the installed app (sw.js keeps it for a moment)
  const share = {
    async take() {
      if (!("caches" in window)) return null;
      const c = await caches.open("saved-share");
      const meta = await c.match("/__share/meta");
      if (!meta) { if (/[?&]shared=/.test(location.search)) history.replaceState(null, "", "/"); return null; }
      const m = await meta.json().catch(() => ({}));
      const files = [];
      for (let i = 0; i < (m.files || 0); i++) {
        const r = await c.match("/__share/file/" + i);
        if (r) { const b = await r.blob(); files.push(new File([b], decodeURIComponent(r.headers.get("x-name") || "shared"), { type: b.type })); }
      }
      await caches.delete("saved-share");
      history.replaceState(null, "", "/");
      return { title: m.title || "", text: m.text || "", url: m.url || "", files };
    },
  };
  const caps = { sample, dictation, user, feedback, link, share };
  window.claude = { use: async name => caps[name] || null };
})();
</script>

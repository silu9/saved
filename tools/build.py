import re, sys
src = open('/mnt/project-files/saved-app/saved.html').read()
shim = open('/mnt/project-files/saved-web/shim.js').read()
head = '''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="description" content="Saved: drop in your Instagram screenshots and Claude sorts them into places, recipes, books and more.">
<meta name="theme-color" content="#E0625B">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" type="image/png" href="/icon-192.png">
<link rel="apple-touch-icon" href="/icon-192.png">
<style>html,body{margin:0}</style>
'''
s = src
s = s.replace('<script type="application/json" id="claude-artifacts-manifest">{"permissions": []}</script>\n', '')
s = s.replace('<meta name="claude:viewport-fit-sides" content="cover">\n', '')
# shim goes right before the app's main script
i = s.index('\n<script>\n')
s = s[:i] + '\n' + shim + s[i:]
# with no cloud library, keep the "Your library" chip but show it as a local profile
s = s.replace('if (!db) { goMemory("Sign in to Claude to keep your saves. Until then, items disappear when you close this page."); return; }',
              'if (!db) { showProfile(await claude.use("user")); goMemory(); return; }')
s = s.replace('"Signed in with your Claude account"', '"Kept on this device"')
s = s.replace('$("syncNote").textContent = "Your saves are kept in this browser.";', '$("syncNote").textContent = "Your saves stay private, in this browser.";')
# HEIC decoder: load from the public CDN only when someone adds a HEIC photo (a normal website can)
j = s.index('<script>/* libheif-js')
s = s[:j]
old = '    if (typeof window.libheif !== "function") throw new Error("HEIC decoder missing");'
assert old in s
s = s.replace(old, '''    if (typeof window.libheif !== "function") {
      for (const url of ["https://cdn.jsdelivr.net/npm/libheif-js@1.18.2/libheif/libheif.js", "https://unpkg.com/libheif-js@1.18.2/libheif/libheif.js"]) {
        try { await new Promise((ok, no) => { const t = document.createElement("script"); t.src = url; t.onload = ok; t.onerror = no; document.head.append(t); }); if (typeof window.libheif === "function") break; } catch {}
      }
    }
    if (typeof window.libheif !== "function") throw new Error("HEIC decoder missing");''')
# sw registration
s = s.replace('</body>', '') if '</body>' in s else s
out = head + '</head>\n<body>\n' + s + '\n<script>if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));</script>\n</body>\n</html>\n'
open('/mnt/project-files/saved-web/public/index.html', 'w').write(out)
print(len(out))

# shrink: minify each inline <style> and <script> with esbuild
import subprocess
ESB = '/tmp/claude-0/-home-claude/189b167c-8247-54b2-b808-756954e65b8b/scratchpad/min/node_modules/.bin/esbuild'
def mini(code, loader):
    r = subprocess.run([ESB, '--minify', '--loader=' + loader, '--target=es2020'], input=code, capture_output=True, text=True)
    if r.returncode: raise SystemExit(r.stderr)
    return r.stdout.strip()
html = open('/mnt/project-files/saved-web/public/index.html').read()
html = re.sub(r'<style>([\s\S]*?)</style>', lambda m: '<style>' + mini(m.group(1), 'css') + '</style>', html)
html = re.sub(r'<script>([\s\S]*?)</script>', lambda m: '<script>' + mini(m.group(1), 'js') + '</script>', html)
open('/mnt/project-files/saved-web/public/index.html', 'w').write(html)
print('minified', len(html))

# deliver: the full page is gzipped into app.bin; a tiny index.html unpacks and shows it
import gzip, os
full = open('/mnt/project-files/saved-web/public/index.html','rb').read()
open('/mnt/project-files/saved-web/app.html','wb').write(full)
open('/mnt/project-files/saved-web/public/app.bin','wb').write(gzip.compress(full, 9, mtime=0))
loader = '''<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Saved</title><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="description" content="Drop in your Instagram screenshots and Claude sorts them into places, recipes, books and more."><meta name="theme-color" content="#E0625B"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" type="image/png" href="/icon-192.png"><link rel="apple-touch-icon" href="/icon-192.png"></head><body style="margin:0;background:#f4f1ef"><script>(async()=>{const r=await fetch("/app.bin?v=VER");if(!r.ok)throw 0;const t=await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).text();document.open();document.write(t);document.close()})().catch(()=>{document.body.textContent="Saved couldn't load. Refresh the page, or try an up-to-date browser."})</script></body></html>
'''.replace('VER', str(len(full)))
open('/mnt/project-files/saved-web/public/index.html','w').write(loader)
print('app.bin', os.path.getsize('/mnt/project-files/saved-web/public/app.bin'), 'loader', len(loader))

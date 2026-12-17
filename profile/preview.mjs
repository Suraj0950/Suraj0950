// Builds preview.html from README.md (light and dark) and serves it at http://localhost:4321
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const root = new URL('../', import.meta.url);
const readme = await readFile(new URL('README.md', root), 'utf8');

async function column(mode) {
  let html = readme.replace(/<!--.*?-->/g, '').replace(/<picture><source[^>]*><img src="profile\/cards\/(.+?)-light\.svg"/g, (_, id) => `<img data-card="${id}-${mode}"`);
  for (const [tag, file] of html.matchAll(/data-card="([^"]+)"/g)) {
    const svg = await readFile(new URL(`profile/cards/${file}.svg`, root));
    html = html.replace(tag, `src="data:image/svg+xml;base64,${svg.toString('base64')}"`);
  }
  return `<section class="${mode}"><article>${html.replaceAll('</picture>', '')}</article></section>`;
}

const page = `<title>Profile README preview</title>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
body{margin:0;background:#888;font:14px system-ui,sans-serif}
nav{position:sticky;top:0;z-index:1;display:flex;gap:8px;justify-content:center;padding:10px;background:#1f2328}
button{font:inherit;padding:6px 16px;border-radius:6px;border:1px solid #555;background:#2d333b;color:#fff;cursor:pointer}
button[aria-pressed=true]{background:#9b14d8;border-color:#9b14d8}
section{display:none;padding:24px 16px;min-height:100vh}
section.on{display:block}
.light{background:#fff}.dark{background:#0d1117}
article{max-width:846px;margin:0 auto}
article p{margin:0 0 16px;line-height:1.5}
article img{max-width:100%;height:auto;vertical-align:middle}
</style>
<nav><button data-m="light">Light</button><button data-m="dark">Dark</button></nav>
${await column('light')}
${await column('dark')}
<script>
const show = (m) => {
  for (const s of document.querySelectorAll('section')) s.classList.toggle('on', s.className.split(' ')[0] === m);
  for (const b of document.querySelectorAll('button')) b.setAttribute('aria-pressed', b.dataset.m === m);
};
for (const b of document.querySelectorAll('button')) b.onclick = () => show(b.dataset.m);
show(matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
</script>
`;
await writeFile(new URL('preview.html', root), page);
if (!process.argv.includes('--build-only')) {
  createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page))
    .listen(4321, '127.0.0.1', () => console.log('Preview: http://localhost:4321'));
}

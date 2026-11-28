#!/usr/bin/env node
// The kit's JS writes some text of its own (opening-hours line, the nav button's name, pause buttons, the map's copy
// button). It picks the language once from <html lang>: German and English, English for anything else. This loads
// assets/system.js in a real headless Chrome on a German and an English page and checks that (1) German day words
// ("Mo bis Fr", "werktags", "täglich", "am Wochenende") mark today's row like the English ones do, (2) the "open now"
// line is written in the page's language. Prints "skip" and exits 0 when no Chrome is found.
//
//   node tests/kit-lang.mjs            (CHROME_PATH picks the browser)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const skill = path.join(here, '..', 'skills', 'taste-skill');
const { PIPE_STDIO, pipeSocket } = await import(pathToFileURL(path.join(skill, 'scripts', 'cdp-pipe.mjs')).href);

const exe = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => p && fs.existsSync(p));
if (!exe) { console.log('skip - no Chrome found'); process.exit(0); }

const page = (lang, a, b, c) => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>t</title></head><body>
<p data-open-now>placeholder</p>
<dl class="hours" id="a" data-tz="Europe/Berlin">${a}</dl>
<dl class="hours" id="b" data-tz="Europe/Berlin">${b}</dl>
<dl class="hours" id="c" data-tz="Europe/Berlin">${c}</dl>
<script type="module" src="/assets/system.js"></script></body></html>`;
const pages = {
  '/de.html': page('de',
    '<dt>täglich</dt><dd>0 bis 24 Uhr</dd>',
    '<dt>Mo bis Fr</dt><dd>8 bis 18 Uhr</dd><dt>Sa</dt><dd>9 bis 16 Uhr</dd><dt>So</dt><dd>geschlossen</dd>',
    '<dt>werktags</dt><dd>8-18</dd><dt>am Wochenende</dt><dd>10-14</dd>'),
  '/en.html': page('en',
    '<dt>Daily</dt><dd>0 to 24</dd>',
    '<dt>Mon to Fri</dt><dd>8 to 18</dd><dt>Sat</dt><dd>9 to 16</dd><dt>Sun</dt><dd>Closed</dd>',
    '<dt>Weekdays</dt><dd>8-18</dd><dt>Weekends</dt><dd>10-14</dd>'),
};
const server = http.createServer((req, res) => {
  const u = req.url.split('?')[0];
  if (pages[u]) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages[u]); }
  const f = path.join(skill, u);
  if (!f.startsWith(skill + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': u.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

let failed = 0;
const ok = (name, cond, extra = '') => { if (cond) console.log('ok - ' + name); else { failed++; console.log('FAIL - ' + name + (extra ? ' (' + extra + ')' : '')); } };

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'taste-lang-'));
const args = ['--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--mute-audio'];
if (process.getuid && process.getuid() === 0) args.push('--no-sandbox');
args.push('about:blank');
const child = spawn(exe, args, { stdio: PIPE_STDIO });
const kill = () => { try { child.kill('SIGKILL'); } catch { /* gone */ } };
const guard = setTimeout(() => { console.log('FAIL - timed out'); kill(); process.exit(1); }, 90000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  const ws = pipeSocket(child);
  await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
  let id = 0; const pend = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
  const send = (method, params = {}, sessionId) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
  const { result: { targetId } } = await send('Target.createTarget', { url: 'about:blank' });
  const { result: { sessionId } } = await send('Target.attachToTarget', { targetId, flatten: true });
  const ev = async (x) => (await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }, sessionId)).result.result.value;

  const read = async (p) => {
    await send('Page.navigate', { url: `http://127.0.0.1:${port}${p}` }, sessionId);
    for (let i = 0; i < 80; i++) { await sleep(150); if (await ev(`document.readyState === 'complete' && document.querySelector('dt.is-today') !== null`)) break; }
    return JSON.parse(await ev(`JSON.stringify({ line: document.querySelector('[data-open-now]').textContent,
      a: document.querySelectorAll('#a dt.is-today').length, b: document.querySelectorAll('#b dt.is-today').length, c: document.querySelectorAll('#c dt.is-today').length })`));
  };
  await send('Page.enable', {}, sessionId);
  const de = await read('/de.html'), en = await read('/en.html');
  ok('de: "täglich" marks today', de.a === 1, JSON.stringify(de));
  ok('de: "Mo bis Fr / Sa / So" marks exactly one row', de.b === 1, JSON.stringify(de));
  ok('de: "werktags / am Wochenende" marks exactly one row', de.c === 1, JSON.stringify(de));
  ok('de: the open-now line is German', /^Jetzt geöffnet, bis 24:00 Uhr$/.test(de.line), de.line);
  ok('en: day words mark one row each (no regression)', en.a === 1 && en.b === 1 && en.c === 1, JSON.stringify(en));
  ok('en: the open-now line is English', /^Open now, until 24:00$/.test(en.line), en.line);
} catch (e) { failed++; console.log('FAIL - ' + (e && e.message)); }
finally { clearTimeout(guard); kill(); server.close(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* chrome still letting go */ } }
process.exit(failed ? 1 : 0);

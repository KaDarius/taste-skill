#!/usr/bin/env node
// The scripts drive Chrome over a pipe (--remote-debugging-pipe), not a port: with a port, any local process that reaches
// loopback can attach to the browser and open file:// pages. This starts a real headless Chrome the way the scripts do
// and checks that (1) the commands the scripts send work through scripts/cdp-pipe.mjs in both listener styles
// (addEventListener, as shoot/perf/effects/moments use, and on* properties, as consistency/icons use), (2) a page is
// reached with a flat session, and (3) Chrome opened no listening TCP port. Prints "skip" and exits 0 when no Chrome is found.
//
//   node tests/cdp-pipe.mjs            (CHROME_PATH picks the browser)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const { PIPE_STDIO, pipeSocket } = await import(pathToFileURL(path.join(here, '..', 'skills', 'taste-skill', 'scripts', 'cdp-pipe.mjs')).href);

const exe = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => p && fs.existsSync(p));
if (!exe) { console.log('skip - no Chrome found'); process.exit(0); }

let failed = 0;
const ok = (name, cond, extra = '') => { if (cond) console.log('ok - ' + name); else { failed++; console.log('FAIL - ' + name + (extra ? ' (' + extra + ')' : '')); } };

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'taste-cdp-'));
const args = ['--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--mute-audio'];
if (process.getuid && process.getuid() === 0) args.push('--no-sandbox'); // Chrome refuses to run as root without it
args.push('about:blank');
const child = spawn(exe, args, { stdio: PIPE_STDIO });
const kill = () => { try { child.kill('SIGKILL'); } catch { /* gone */ } };
const guard = setTimeout(() => { console.log('FAIL - timed out'); kill(); process.exit(1); }, 60000);

try {
  // addEventListener style
  const ws = pipeSocket(child);
  await new Promise((r, j) => { ws.addEventListener('open', r, { once: true }); ws.addEventListener('error', j, { once: true }); });
  let id = 0; const pend = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
  const send = (method, params = {}, sessionId) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });

  const v = await send('Browser.getVersion');
  ok('Browser.getVersion answers over the pipe', !!(v.result && v.result.product), JSON.stringify(v).slice(0, 80));
  const { result: { targetId } } = await send('Target.createTarget', { url: 'about:blank' });
  const { result: { sessionId } } = await send('Target.attachToTarget', { targetId, flatten: true });
  const r = await send('Runtime.evaluate', { expression: '6 * 7', returnByValue: true }, sessionId);
  ok('a page is reached through a flat session', r.result && r.result.result && r.result.result.value === 42, JSON.stringify(r).slice(0, 80));
  const big = await send('Runtime.evaluate', { expression: `'é€' .repeat(200000).length`, returnByValue: true }, sessionId);
  ok('a large reply with multi-byte text arrives whole', big.result && big.result.result && big.result.result.value === 400000);

  // no listening TCP port owned by Chrome (Linux and macOS; skipped where lsof is missing)
  try {
    const out = execFileSync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-a', '-p', String(child.pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    ok('Chrome listens on no TCP port', out.trim() === '', out.trim().split('\n')[1] || '');
  } catch (e) { if (e.status === 1) ok('Chrome listens on no TCP port', true); else console.log('skip - lsof unavailable, port check not run'); }

  // on* property style (consistency.mjs, icons.mjs): a second reader on the same pipe is not needed, the property takes over
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 9001) { ok('the on* property style receives replies', !!(d.result && d.result.product)); ws.close(); } };
  ws.send(JSON.stringify({ id: 9001, method: 'Browser.getVersion' }));
  await new Promise((res) => { ws.onclose = res; setTimeout(res, 5000); });
  ok('closing the pipe ends the socket', ws.readyState === 3);
} catch (e) { failed++; console.log('FAIL - ' + (e && e.message)); }
finally { clearTimeout(guard); kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* chrome still letting go */ } }
process.exit(failed ? 1 : 0);

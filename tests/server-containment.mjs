#!/usr/bin/env node
// The static server in scripts/effects.mjs must serve only files inside the folder it was given. Three ways out are
// tried against a scratch folder: a symlinked file, a symlinked folder, and a sibling folder whose name starts with the
// root's name ("site-private" next to "site"), which a bare startsWith(root) check lets through. A normal file, and a
// link to the kit's own assets folder (install.sh and kit-clean link it into a site), must still be served. Exits 1 when any of them is served, 2 when the server could not be started.
//
//   node tests/server-containment.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const effects = path.join(here, '..', 'skills', 'taste-skill', 'scripts', 'effects.mjs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'taste-containment-'));
const site = path.join(tmp, 'site');
const outside = path.join(tmp, 'outside');
const sibling = path.join(tmp, 'site-private');
for (const d of [site, outside, sibling]) fs.mkdirSync(d);
fs.writeFileSync(path.join(site, 'index.html'), '<!doctype html><title>ok</title>');
fs.writeFileSync(path.join(site, 'ok.txt'), 'inside');
fs.writeFileSync(path.join(outside, 'secret.txt'), 'SECRET');
fs.writeFileSync(path.join(sibling, 'secret.txt'), 'SECRET');
fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(site, 'link.txt'));
fs.symlinkSync(outside, path.join(site, 'linkdir'));
fs.symlinkSync(path.join(here, '..', 'skills', 'taste-skill', 'assets'), path.join(site, 'assets')); // how install.sh and kit-clean put the kit's assets into a site

const port = 5240 + Math.floor(Math.random() * 50);
const child = spawn(process.execPath, [effects, 'serve', '--root', site, '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });

const get = (p) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: p }, (res) => {
    let body = ''; res.on('data', (c) => (body += c)); res.on('end', () => resolve({ status: res.statusCode, body }));
  }).on('error', reject);
});
const up = async () => { for (let i = 0; i < 50; i++) { try { await get('/ok.txt'); return true; } catch { await new Promise((r) => setTimeout(r, 100)); } } return false; };

let failed = 0;
const expect = (name, ok, got) => { if (ok) console.log('ok - ' + name); else { failed++; console.log('FAIL - ' + name + ' (' + got + ')'); } };

try {
  if (!(await up())) { console.error('the server did not start'); process.exitCode = 2; }
  else {
    const a = await get('/ok.txt');
    expect('a file inside the folder is served', a.status === 200 && a.body === 'inside', a.status);
    const b = await get('/link.txt');
    expect('a symlinked file pointing outside is refused', b.status >= 400 && !b.body.includes('SECRET'), b.status);
    const c = await get('/linkdir/secret.txt');
    expect('a file under a symlinked folder is refused', c.status >= 400 && !c.body.includes('SECRET'), c.status);
    const d = await get('/..%2fsite-private%2fsecret.txt');
    expect('a sibling folder sharing the root\'s name prefix is refused', d.status >= 400 && !d.body.includes('SECRET'), d.status);
    const e = await get('/assets/system.js');
    expect('a symlink to the kit\'s own assets folder is still served', e.status === 200 && e.body.length > 1000, e.status);
    if (failed) process.exitCode = 1;
  }
} finally {
  child.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
}

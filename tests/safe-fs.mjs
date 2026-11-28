#!/usr/bin/env node
// scripts/safe-fs.mjs writes output files for the scripts without following a symbolic link below the project folder
// (the working directory). A repository can commit a link at a fixed output name or at the output folder itself; the
// script must refuse it and leave whatever the link points at alone. Exits 1 when any case fails.
//
//   node tests/safe-fs.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const { safeMkdir, safeWrite, safeCopy } = await import(pathToFileURL(path.join(here, '..', 'skills', 'taste-skill', 'scripts', 'safe-fs.mjs')).href);

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'taste-safefs-')));
const project = path.join(tmp, 'project');
const elsewhere = path.join(tmp, 'elsewhere');   // what a malicious link points at
const explicit = path.join(tmp, 'explicit');     // a folder the user names outside the project
for (const d of [project, elsewhere, explicit]) fs.mkdirSync(d);
process.chdir(project);

let failed = 0;
const ok = (name, cond, extra = '') => { if (cond) console.log('ok - ' + name); else { failed++; console.log('FAIL - ' + name + (extra ? ' (' + extra + ')' : '')); } };
const throws = (fn) => { try { fn(); return false; } catch { return true; } };

try {
  safeWrite('out/deep/report.json', '{"a":1}');
  ok('writes a new file and creates the folders under it', fs.readFileSync('out/deep/report.json', 'utf8') === '{"a":1}');

  safeWrite('out/deep/report.json', 'x');
  ok('overwrites a regular file and truncates it', fs.readFileSync('out/deep/report.json', 'utf8') === 'x');

  fs.writeFileSync(path.join(elsewhere, 'victim.txt'), 'KEEP');
  fs.symlinkSync(path.join(elsewhere, 'victim.txt'), 'report.json');
  ok('a symlink at the output name is refused', throws(() => safeWrite('report.json', 'PWNED')));
  ok('  and the file it points at is untouched', fs.readFileSync(path.join(elsewhere, 'victim.txt'), 'utf8') === 'KEEP');

  fs.symlinkSync(path.join(elsewhere, 'created.txt'), 'dangling.json');
  ok('a dangling symlink at the output name is refused', throws(() => safeWrite('dangling.json', 'PWNED')));
  ok('  and its target is not created', !fs.existsSync(path.join(elsewhere, 'created.txt')));

  fs.symlinkSync(elsewhere, 'shots');
  ok('a symlinked output folder is refused', throws(() => safeWrite('shots/index.html', 'PWNED')));
  ok('  also by safeMkdir', throws(() => safeMkdir('shots/sub')));
  ok('  and nothing is written through it', !fs.existsSync(path.join(elsewhere, 'index.html')) && !fs.existsSync(path.join(elsewhere, 'sub')));

  fs.mkdirSync('real'); fs.symlinkSync(elsewhere, path.join('real', 'inner'));
  ok('a symlink on the way down is refused', throws(() => safeWrite('real/inner/deeper/x.txt', 'PWNED')));
  ok('  and nothing is created through it', !fs.existsSync(path.join(elsewhere, 'deeper')));

  fs.writeFileSync('plain-file', 'f');
  ok('a file where a folder is needed is refused', throws(() => safeMkdir('plain-file/sub')));

  safeWrite(path.join(explicit, 'a', 'b.txt'), 'fine');
  ok('a folder the user names outside the project is written as before', fs.readFileSync(path.join(explicit, 'a', 'b.txt'), 'utf8') === 'fine');

  fs.writeFileSync('src.bin', Buffer.from([1, 2, 3]));
  safeCopy('src.bin', 'copies/dst.bin');
  ok('safeCopy copies bytes through the same checks', fs.readFileSync('copies/dst.bin').equals(Buffer.from([1, 2, 3])));
  fs.symlinkSync(path.join(elsewhere, 'victim.txt'), path.join('copies', 'linked.bin'));
  ok('safeCopy refuses a symlink at the destination', throws(() => safeCopy('src.bin', 'copies/linked.bin')) && fs.readFileSync(path.join(elsewhere, 'victim.txt'), 'utf8') === 'KEEP');
} finally {
  process.chdir(here);
  fs.rmSync(tmp, { recursive: true, force: true });
}
if (failed) process.exitCode = 1;

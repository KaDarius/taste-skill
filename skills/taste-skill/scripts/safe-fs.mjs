// Output writes that never follow a symbolic link below the project folder.
//
// A repository can commit a symlink at a fixed output name (report.json, index.html, files.json ...) or at a folder on the
// way (the --out folder itself). fs.writeFileSync and fs.mkdirSync(..., { recursive: true }) follow it, so a script run in
// that repository would overwrite or create a file wherever the link points, with the permissions of whoever runs it.
//
//   safeMkdir(dir)         create dir one level at a time; a level that is a symlink or not a folder is refused
//   safeWrite(file, data)  safeMkdir the parent, then open the file with O_NOFOLLOW, check it is a regular file, truncate, write
//
// "Below the project folder" means below process.cwd(), the project folder everywhere else in these scripts. A path the user
// names outside it (--out /tmp/shots) is theirs to choose and is written as before; a link above the project folder
// (a symlinked home or /tmp) is the system's own and is not looked at. Dangling links are refused like any other.
import fs from 'node:fs';
import path from 'node:path';

const refuse = (p, why) => new Error(`refusing to write through ${p}: ${why}`);

// the path parts of abs below the project folder, or null when abs is the folder itself or outside it
function below(abs) {
  const root = process.cwd();
  const rel = path.relative(root, abs);
  if (rel === '' || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
  return { root, parts: rel.split(path.sep) };
}

const lstat = (p) => { try { return fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };

export function safeMkdir(dir) {
  const abs = path.resolve(dir);
  const b = below(abs);
  if (!b) { fs.mkdirSync(abs, { recursive: true }); return abs; }
  let cur = b.root;
  for (const part of b.parts) {
    cur = path.join(cur, part);
    const st = lstat(cur);
    if (!st) { try { fs.mkdirSync(cur); } catch (e) { if (e.code !== 'EEXIST') throw e; } const again = lstat(cur); if (!again || again.isSymbolicLink() || !again.isDirectory()) throw refuse(cur, 'it changed while it was being created'); continue; }
    if (st.isSymbolicLink()) throw refuse(cur, 'it is a symbolic link');
    if (!st.isDirectory()) throw refuse(cur, 'it is not a folder');
  }
  return abs;
}

export function safeWrite(file, data) {
  const abs = path.resolve(file);
  safeMkdir(path.dirname(abs));
  if (!below(abs)) { fs.writeFileSync(abs, data); return; }
  const st = lstat(abs);
  if (st && st.isSymbolicLink()) throw refuse(abs, 'it is a symbolic link');
  const c = fs.constants;
  // O_NOFOLLOW is missing on Windows; the lstat above is the check there
  const fd = fs.openSync(abs, c.O_WRONLY | c.O_CREAT | (c.O_NOFOLLOW || 0), 0o644);
  try {
    if (!fs.fstatSync(fd).isFile()) throw refuse(abs, 'it is not a regular file');
    fs.ftruncateSync(fd, 0);
    fs.writeFileSync(fd, data);
  } finally { fs.closeSync(fd); }
}

// a file copied into an output folder goes through the same checks
export function safeCopy(from, to) { safeWrite(to, fs.readFileSync(from)); }

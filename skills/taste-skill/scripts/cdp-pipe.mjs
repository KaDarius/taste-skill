// Chrome DevTools Protocol over a pipe instead of a port.
//
// Started with --remote-debugging-port, Chrome listens on 127.0.0.1 and authenticates nobody: any other local process
// that reaches loopback can attach, drive the browser and open file:// pages. Started with --remote-debugging-pipe,
// Chrome reads commands from file descriptor 3 and writes replies to 4, so the channel exists only between the script
// that launched Chrome and that Chrome.
//
//   const child = spawn(chrome, ['--headless=new', '--remote-debugging-pipe', ...], { stdio: PIPE_STDIO });
//   const ws = pipeSocket(child);   // the part of the WebSocket API the scripts use: send, close, readyState,
//                                   // addEventListener / removeEventListener and onopen / onmessage / onerror / onclose
//
// The pipe is the browser's own endpoint, the one /json/version gave as webSocketDebuggerUrl: target pages are reached
// with Target.attachToTarget { flatten: true } and a sessionId. Messages are JSON, each ended by a NUL byte.
export const PIPE_STDIO = ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'];

export function pipeSocket(child) {
  const to = child.stdio && child.stdio[3], from = child.stdio && child.stdio[4];
  if (!to || !from) throw new Error('Chrome was not started with a DevTools pipe (stdio: PIPE_STDIO)');
  const handlers = { message: new Set(), error: new Set(), close: new Set() };
  const props = { onmessage: null, onerror: null, onclose: null };
  const ws = { readyState: 1 };
  const emit = (type, ev) => {
    const p = props['on' + type]; if (p) p(ev);
    for (const h of [...handlers[type]]) { if (h.once) handlers[type].delete(h); h.fn(ev); }
  };
  for (const t of ['message', 'error', 'close']) Object.defineProperty(ws, 'on' + t, { get: () => props['on' + t], set: (f) => { props['on' + t] = f; } });
  // the pipe is open from the start: "open" fires on the next turn of the event loop, once the caller has listened
  Object.defineProperty(ws, 'onopen', { set: (f) => { if (f) setImmediate(() => f({ type: 'open' })); } });
  ws.addEventListener = (type, fn, opts) => {
    if (type === 'open') { setImmediate(() => fn({ type: 'open' })); return; }
    if (handlers[type]) handlers[type].add({ fn, once: !!(opts && opts.once) });
  };
  ws.removeEventListener = (type, fn) => { if (handlers[type]) for (const h of handlers[type]) if (h.fn === fn) handlers[type].delete(h); };
  ws.send = (text) => { if (ws.readyState !== 1) throw new Error('DevTools pipe is closed'); to.write(text + '\0'); };
  let closed = false;
  const done = () => { if (closed) return; closed = true; ws.readyState = 3; emit('close', { type: 'close' }); };
  ws.close = () => { try { to.end(); } catch { /* already closed */ } done(); };

  let buf = '';
  from.setEncoding('utf8');
  from.on('data', (d) => {
    buf += d;
    for (let i = buf.indexOf('\0'); i >= 0; i = buf.indexOf('\0')) {
      const m = buf.slice(0, i); buf = buf.slice(i + 1);
      if (m) emit('message', { type: 'message', data: m });
    }
  });
  from.on('close', done);
  from.on('error', (e) => { emit('error', e); done(); });
  to.on('error', (e) => { emit('error', e); done(); });
  return ws;
}

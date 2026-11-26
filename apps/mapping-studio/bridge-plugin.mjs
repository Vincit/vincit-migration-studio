/* global process, URL, fetch, AbortSignal, setTimeout */
// Dev server only: lets the app start and restart the local Claude bridge from its status light.
// Fixed actions, same-origin only, and a restart only ever stops a process that is the bridge itself.
import { execFile, spawn } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBridgeControl } from '../cli-bridge/src/control.ts';

const PORT = Number(process.env.MMS_BRIDGE_PORT ?? 5174);
const root = fileURLToPath(new URL('../../', import.meta.url));

const run = (cmd, args) =>
  new Promise((resolve) => execFile(cmd, args, { timeout: 4000 }, (err, stdout) => resolve(err ? '' : String(stdout))));

const control = createBridgeControl({
  probe: async () => {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(1500) });
      const body = await res.json();
      return res.ok ? { ok: true, jobs: Array.isArray(body.jobs) ? body.jobs : [] } : { ok: false };
    } catch {
      return { ok: false };
    }
  },
  listeningPid: async () => {
    const out = (await run('lsof', ['-ti', `tcp:${PORT}`, '-sTCP:LISTEN'])).trim().split('\n')[0];
    return out ? Number(out) : undefined;
  },
  commandOf: async (pid) => (await run('ps', ['-o', 'command=', '-p', String(pid)])) + (await run('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'])),
  kill: async (pid) => {
    process.kill(pid, 'SIGTERM');
  },
  spawnBridge: () => {
    const log = openSync(join(tmpdir(), 'mms-bridge.log'), 'a');
    const child = spawn('npm', ['run', 'bridge'], { cwd: root, detached: true, stdio: ['ignore', log, log] });
    // A missing npm must not take the dev server down; the status light stays grey and says nothing started.
    child.on('error', () => undefined);
    child.unref();
    closeSync(log);
  },
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
});

const sameOrigin = (req) => {
  const host = String(req.headers.host ?? '');
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return false;
  const origin = req.headers.origin;
  return origin === undefined || origin === `http://${host}`;
};

export function bridgeControl() {
  return {
    name: 'mms-bridge-control',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__bridge', async (req, res) => {
        const send = (code, body) => {
          res.statusCode = code;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(body));
        };
        if (!sameOrigin(req)) return send(403, { error: 'Not allowed.' });
        const action = (req.url ?? '').replace(/^\/+|\?.*$/g, '');
        if (action === 'status' && req.method === 'GET') return send(200, await control.status());
        if (action === 'start' && req.method === 'POST') return send(200, await control.start());
        if (action === 'restart' && req.method === 'POST') return send(200, await control.restart());
        return send(404, { error: 'Unknown action.' });
      });
    },
  };
}

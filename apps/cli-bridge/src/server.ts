import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { JOBS, isJobId, previewJob, runJob, type JobId, type Runner } from '@mms/ai-harness';

export interface BridgeOptions {
  readonly runner: Runner;
  /** Folder holding `<job-id>.md` prompt files. */
  readonly promptsDir: string;
  readonly maxRetries?: number;
}

const ALLOWED_ORIGINS = new Set(['http://127.0.0.1:5173', 'http://localhost:5173']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const MAX_BODY = 1_000_000;

function hostName(host: string | undefined): string {
  if (!host) return '';
  return host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : (host.split(':')[0] ?? '');
}

function send(res: ServerResponse, status: number, body: unknown, origin?: string): void {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers['access-control-allow-origin'] = origin;
    headers['access-control-allow-headers'] = 'content-type';
    headers['access-control-allow-methods'] = 'GET,POST,OPTIONS';
    headers['vary'] = 'Origin';
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('Body too large.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString() || 'null'));
      } catch {
        reject(new Error('Body is not valid JSON.'));
      }
    });
    req.on('error', reject);
  });
}

/** Local HTTP bridge. Fixed job ids only; nothing from a request is ever executed. */
export function createBridge(options: BridgeOptions): Server {
  const loadPrompt = (id: JobId): Promise<string> => readFile(join(options.promptsDir, `${id}.md`), 'utf8');

  return createServer((req, res) => {
    void (async () => {
      const origin = req.headers.origin;
      if (!LOOPBACK_HOSTS.has(hostName(req.headers.host))) {
        return send(res, 403, { error: 'Host not allowed.' });
      }
      if (origin !== undefined && !ALLOWED_ORIGINS.has(origin)) {
        return send(res, 403, { error: 'Origin not allowed.' });
      }
      if (req.method === 'OPTIONS') return send(res, 204, {}, origin);

      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/health') {
        return send(res, 200, { ok: true, jobs: Object.keys(JOBS) }, origin);
      }

      const match = /^\/jobs\/([^/]+)\/(preview|run)$/.exec(url.pathname);
      if (req.method !== 'POST' || !match) return send(res, 404, { error: 'Not found.' }, origin);
      const [, id = '', action] = match;
      if (!isJobId(id)) return send(res, 404, { error: `Unknown job "${id}".` }, origin);

      let input: unknown;
      try {
        input = await readBody(req);
      } catch (e) {
        return send(res, 400, { error: (e as Error).message }, origin);
      }

      try {
        if (action === 'preview') {
          const p = await previewJob(id, input, loadPrompt);
          return send(res, p.ok ? 200 : 422, p, origin);
        }
        // The browser gave up (Cancel, closed tab): stop the model call instead of paying for an answer nobody reads.
        const gone = new AbortController();
        res.on('close', () => {
          if (!res.writableEnded) gone.abort();
        });
        const result = await runJob(id, input, {
          runner: options.runner,
          signal: gone.signal,
          loadPrompt,
          ...(options.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
        });
        return send(res, result.status === 'refused' ? 422 : 200, result, origin);
      } catch (e) {
        return send(res, 502, { error: (e as Error).message }, origin);
      }
    })();
  });
}

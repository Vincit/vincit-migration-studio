import type { FillRequest, FindTablesRequest, MapAssistRequest, ProposeRequest } from '@mms/studio-model';

/** The local CLI bridge (apps/cli-bridge). Optional: when it is not running the app says so and uploads still work. */
const BASE: string =
  (import.meta as { env?: Record<string, string | undefined> }).env?.['VITE_BRIDGE_URL'] ??
  'http://127.0.0.1:5174';

export type BridgePreview = { ok: true; payloadJson: string; prompt: string };
export type BridgeRun =
  | { status: 'ok' | 'needs-review'; output: unknown; issues: string[]; attempts: number }
  | { status: 'refused'; error: string };

async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok && res.status !== 422) throw new Error(json.error ?? `Bridge error ${res.status}.`);
  return json;
}

export async function bridgeAvailable(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/health`);
    return res.ok;
  } catch {
    return false;
  }
}

export const previewFindTables = (req: FindTablesRequest): Promise<BridgePreview | { ok: false; error: string }> =>
  post('/jobs/find-source-tables/preview', req);

export const runFindTables = (req: FindTablesRequest, signal?: AbortSignal): Promise<BridgeRun> =>
  post('/jobs/find-source-tables/run', req, signal);

export const previewProposeMapping = (
  req: ProposeRequest,
): Promise<BridgePreview | { ok: false; error: string }> => post('/jobs/propose-mapping/preview', req);

export const runProposeMapping = (req: ProposeRequest, signal?: AbortSignal): Promise<BridgeRun> =>
  post('/jobs/propose-mapping/run', req, signal);

export const previewFillFieldList = (
  req: FillRequest,
): Promise<BridgePreview | { ok: false; error: string }> => post('/jobs/fill-field-list/preview', req);

export const runFillFieldList = (req: FillRequest, signal?: AbortSignal): Promise<BridgeRun> =>
  post('/jobs/fill-field-list/run', req, signal);

export const previewMapAssist = (
  req: MapAssistRequest,
): Promise<BridgePreview | { ok: false; error: string }> => post('/jobs/map-assist/preview', req);

export const runMapAssist = (req: MapAssistRequest, signal?: AbortSignal): Promise<BridgeRun> =>
  post('/jobs/map-assist/run', req, signal);

/**
 * Start and restart of the bridge, offered by the dev server only (`/__bridge/*`). In a built app these answer 404, so
 * `undefined` means "no control here": the status light still shows, without buttons.
 */
export interface BridgeState {
  state: 'running' | 'stopped';
  jobs: string[];
  message?: string;
}

async function control(action: 'status' | 'start' | 'restart'): Promise<BridgeState | undefined> {
  try {
    const res = await fetch(`/__bridge/${action}`, { method: action === 'status' ? 'GET' : 'POST' });
    if (!res.ok) return undefined;
    const body = (await res.json()) as Partial<BridgeState>;
    return body.state === 'running' || body.state === 'stopped'
      ? { state: body.state, jobs: body.jobs ?? [], ...(body.message ? { message: body.message } : {}) }
      : undefined;
  } catch {
    return undefined;
  }
}

export const bridgeControl = {
  status: () => control('status'),
  start: () => control('start'),
  restart: () => control('restart'),
};

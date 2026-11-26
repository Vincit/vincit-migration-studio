import { readFileSync } from 'node:fs';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildPayload,
  parseJsonAnswer,
  previewJob,
  runJob,
  type FindSourceTablesInput,
  type JobId,
} from '@mms/ai-harness';
import { createBridge } from '@mms/cli-bridge';

const promptsDir = fileURLToPath(new URL('../../../prompts', import.meta.url));
const loadPrompt = (id: JobId): string => readFileSync(`${promptsDir}/${id}.md`, 'utf8');

const input: FindSourceTablesInput = {
  entity: 'Fixed Asset',
  system: 'SAP ECC 6.0 classic FI-AA',
  scope: 'Nordics, company codes FI, SE, DK',
  target: {
    name: 'FIXED_ASST_M',
    sheets: [
      { name: 'General', fields: [{ name: 'ASSET_CLASS', type: 'C', length: 8, required: true }] },
      { name: 'Account Assignment', fields: [{ name: 'COST_CENTER', type: 'C', length: 10 }] },
    ],
  },
};

const goodOutput = {
  tables: [
    {
      table: 'ANLA',
      category: 'master',
      description: 'Asset master record segment',
      keyFields: ['BUKRS', 'ANLN1', 'ANLN2'],
      fieldsToExtract: ['BUKRS', 'ANLN1', 'ANLN2', 'ANLKL'],
      joinTo: ['ANLZ'],
      usedBy: ['General'],
      sources: [{ title: 'SAP Help: ANLA', url: 'https://help.sap.com/' }],
    },
    {
      table: 'ANLZ',
      category: 'master',
      description: 'Time-dependent allocations',
      keyFields: ['BUKRS', 'ANLN1', 'ANLN2', 'BDATU'],
      fieldsToExtract: ['BUKRS', 'ANLN1', 'ANLN2', 'BDATU', 'KOSTL'],
      joinTo: ['ANLA'],
      usedBy: ['Account Assignment'],
      sources: [],
    },
  ],
};

describe('M19 payload (structure only)', () => {
  it('M19-01 a valid input builds a payload that holds only structure', () => {
    const r = buildPayload('find-source-tables', input);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.json).toContain('ASSET_CLASS');
  });

  it('M19-02 data-like keys are refused anywhere in the input', () => {
    const bad = { ...input, target: { ...input.target, sheets: [{ name: 'General', fields: [{ name: 'A', samples: ['x'] }] }] } };
    const r = buildPayload('find-source-tables', bad);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/row data/);
  });

  it('M19-03 unknown keys are refused by the strict schema', () => {
    const r = buildPayload('find-source-tables', { ...input, secretNote: 'x' });
    expect(r.ok).toBe(false);
  });

  it('M19-04 preview shows the rendered prompt with payload and schema, no model call', async () => {
    const p = await previewJob('find-source-tables', input, loadPrompt);
    expect(p.ok).toBe(true);
    if (p.ok) {
      expect(p.prompt).toContain('FIXED_ASST_M');
      expect(p.prompt).toContain('"tables"');
      expect(p.prompt).not.toContain('{{');
    }
  });
});

describe('M19 table categories', () => {
  const base = { description: 'd', keyFields: [], fieldsToExtract: [], joinTo: [], sources: [] };
  const sheets = ['General', 'Account Assignment'];
  const tables = (extra: object[]) => ({
    tables: [
      { ...base, table: 'ANLA', category: 'master', usedBy: ['General', 'Account Assignment'] },
      ...extra,
    ],
  });
  it('M19-16 config, text and check tables may feed no sheet', async () => {
    const out = tables([
      { ...base, table: 'T093', category: 'config', usedBy: [] },
      { ...base, table: 'CSKS', category: 'check', usedBy: [] },
    ]);
    const r = await runJob('find-source-tables', input, { runner: async () => JSON.stringify(out), loadPrompt });
    expect(sheets.length).toBe(2);
    expect(r.status).toBe('ok');
  });

  it('M19-17 a master table that feeds no sheet is flagged, and a missing category is refused', async () => {
    const bad = tables([{ ...base, table: 'ANLB', category: 'master', usedBy: [] }]);
    const r = await runJob('find-source-tables', input, { runner: async () => JSON.stringify(bad), loadPrompt, maxRetries: 0 });
    expect(r.status).toBe('needs-review');
    if (r.status === 'needs-review') expect(r.issues.join(' ')).toContain('feeds no target sheet');
    const noCat = { tables: [{ ...base, table: 'ANLA', usedBy: ['General'] }] };
    const r2 = await runJob('find-source-tables', input, { runner: async () => JSON.stringify(noCat), loadPrompt, maxRetries: 0 });
    expect(r2.status).toBe('needs-review');
  });
});

describe('M19 guided run', () => {
  it('M19-05 valid answer is ok on attempt 1 (also inside a json fence)', async () => {
    const r = await runJob('find-source-tables', input, {
      runner: async () => '```json\n' + JSON.stringify(goodOutput) + '\n```',
      loadPrompt,
    });
    expect(r.status).toBe('ok');
    if (r.status === 'ok') expect(r.attempts).toBe(1);
  });

  it('M19-06 invalid JSON retries with feedback, then succeeds', async () => {
    const prompts: string[] = [];
    const answers = ['not json', JSON.stringify(goodOutput)];
    const r = await runJob('find-source-tables', input, {
      runner: async (p) => {
        prompts.push(p);
        return answers.shift() ?? '';
      },
      loadPrompt,
    });
    expect(r.status).toBe('ok');
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('previous answer failed');
  });

  it('M19-07 an uncovered target sheet fails the check; after the limit it is needs-review with the last output kept', async () => {
    const partial = { tables: [goodOutput.tables[0]] };
    let calls = 0;
    const r = await runJob('find-source-tables', input, {
      runner: async () => {
        calls++;
        return JSON.stringify(partial);
      },
      loadPrompt,
      maxRetries: 1,
    });
    expect(calls).toBe(2);
    expect(r.status).toBe('needs-review');
    if (r.status === 'needs-review') {
      expect(r.issues.join(' ')).toContain('Account Assignment');
      expect(r.output).toEqual(partial);
    }
  });

  it('M19-08 a refused input never reaches the runner', async () => {
    let called = false;
    const r = await runJob('find-source-tables', { ...input, rows: [] }, {
      runner: async () => {
        called = true;
        return '';
      },
      loadPrompt,
    });
    expect(r.status).toBe('refused');
    expect(called).toBe(false);
  });

  it('M19-09 parseJsonAnswer reports non-JSON', () => {
    expect(parseJsonAnswer('hello').ok).toBe(false);
  });
});

describe('M19 bridge server', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

  async function start(runner = async () => JSON.stringify(goodOutput)): Promise<number> {
    server = createBridge({ runner, promptsDir });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    return (server.address() as AddressInfo).port;
  }

  function raw(port: number, path: string, headers: Record<string, string>, body?: string) {
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path, method: body ? 'POST' : 'GET', headers }, (res) => {
        let b = '';
        res.on('data', (c: Buffer) => (b += c.toString()));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: b }));
      });
      req.on('error', reject);
      req.end(body);
    });
  }

  it('M19-10 health lists the fixed jobs', async () => {
    const port = await start();
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    expect(await res.json()).toEqual({ ok: true, jobs: ['find-source-tables', 'propose-mapping', 'fill-field-list', 'map-assist'] });
  });

  it('M19-11 preview and run work through HTTP', async () => {
    const port = await start();
    const base = `http://127.0.0.1:${port}/jobs/find-source-tables`;
    const post = (p: string) => fetch(base + p, { method: 'POST', body: JSON.stringify(input) });
    expect((await post('/preview')).status).toBe(200);
    const run = await post('/run');
    expect(run.status).toBe(200);
    expect(((await run.json()) as { status: string }).status).toBe('ok');
  });

  it('M19-12 data-like input is refused with 422', async () => {
    const port = await start();
    const res = await fetch(`http://127.0.0.1:${port}/jobs/find-source-tables/run`, {
      method: 'POST',
      body: JSON.stringify({ ...input, rows: [{ a: 1 }] }),
    });
    expect(res.status).toBe(422);
  });

  it('M19-13 unknown job is 404 and never runs anything', async () => {
    let called = false;
    const port = await start(async () => {
      called = true;
      return '';
    });
    const res = await fetch(`http://127.0.0.1:${port}/jobs/rm-rf/run`, { method: 'POST', body: '{}' });
    expect(res.status).toBe(404);
    expect(called).toBe(false);
  });

  it('M19-14 foreign Host and foreign Origin are refused', async () => {
    const port = await start();
    expect((await raw(port, '/health', { host: 'evil.example' })).status).toBe(403);
    expect((await raw(port, '/health', { host: `127.0.0.1:${port}`, origin: 'https://evil.example' })).status).toBe(403);
    const ok = await raw(port, '/health', { host: `127.0.0.1:${port}`, origin: 'http://127.0.0.1:5173' });
    expect(ok.status).toBe(200);
  });

  it('M19-15 a runner failure is a 502, not a crash', async () => {
    const port = await start(async () => {
      throw new Error('claude not installed');
    });
    const res = await fetch(`http://127.0.0.1:${port}/jobs/find-source-tables/run`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
    expect(res.status).toBe(502);
  });
});

import { describe, expect, it } from 'vitest';
import { buildPayload, checkMapAssist, JOBS, previewJob, type MapAssistInput, type MapAssistOutput } from '@mms/ai-harness';

const input = (over: Partial<MapAssistInput> = {}): MapAssistInput => ({
  entity: 'Fixed Asset',
  system: 'the source system',
  question: 'Where should the company code come from?',
  history: [],
  scope: { sheet: 'General', field: 'Company Code' },
  target: {
    name: 'T',
    sheets: [{ name: 'General', fields: [{ name: 'Company Code', type: 'text', length: 4, required: true }, { name: 'Asset' }] }],
  },
  sourceTables: [
    { table: 'ANLA', fields: [{ name: 'BUKRS', description: 'Company Code' }, { name: 'ANLN1' }] },
  ],
  current: [{ sheet: 'General', field: 'Company Code', kind: 'none', sources: [], status: 'draft' }],
  ...over,
});
const answer = (over: Partial<MapAssistOutput['changes'][number]> = {}): MapAssistOutput => ({
  reply: 'Use BUKRS.',
  changes: [{ sheet: 'General', field: 'Company Code', action: 'setDirect', source: { table: 'ANLA', field: 'BUKRS' }, why: 'Same meaning.', ...over }],
});

describe('M34 the map-assist job', () => {
  it('M34-01 a valid input passes the guard and the preview carries the question', async () => {
    expect(buildPayload('map-assist', input()).ok).toBe(true);
    const p = await previewJob('map-assist', input(), () => '{{payload}}');
    expect(p.ok && p.payloadJson).toContain('Where should the company code come from?');
  });

  it('M34-02 a key that looks like data is refused', () => {
    const bad = input({ current: [{ sheet: 'General', field: 'Asset', kind: 'constant', sources: [], status: 'approved', rows: ['x'] } as never] });
    expect(buildPayload('map-assist', bad).ok).toBe(false);
    const bad2 = { ...input(), value: '1000' };
    expect(buildPayload('map-assist', bad2).ok).toBe(false);
  });

  it('M34-03 mechanical checks catch unknown fields and incomplete changes', () => {
    const i = input();
    expect(checkMapAssist(i, answer({ source: { table: 'ANLA', field: 'NOPE' } })).join(' ')).toContain('not in the source structure');
    expect(checkMapAssist(i, answer({ field: 'Region' })).join(' ')).toContain('not a target field');
    expect(checkMapAssist(i, answer({ source: undefined as never })).join(' ')).toContain('needs a source');
    expect(checkMapAssist(i, answer({ action: 'setConstant', source: undefined as never })).join(' ')).toContain('needs constantText');
  });

  it('M34-04 a valid answer has no issues', () => {
    expect(checkMapAssist(input(), answer())).toEqual([]);
    expect(checkMapAssist(input(), { reply: 'Nothing to change.', changes: [] })).toEqual([]);
  });

  it('M34-05 the job is registered', () => {
    expect(Object.keys(JOBS)).toContain('map-assist');
  });
});

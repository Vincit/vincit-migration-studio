import { describe, expect, it } from 'vitest';
import { createBridgeControl, type BridgeControlDeps } from '../../../apps/cli-bridge/src/control.js';

/** A fake machine: what listens on the port, and what was killed or started. */
function machine(over: Partial<{ listening: number | undefined; command: string; up: boolean; startWorks: boolean }> = {}) {
  const m = { listening: 4242 as number | undefined, command: 'node start.mjs\nn/ws/apps/cli-bridge', up: true, startWorks: true, killed: [] as number[], started: 0, ...over };
  const deps: BridgeControlDeps = {
    probe: async () => (m.up ? { ok: true, jobs: ['map-assist'] } : { ok: false }),
    listeningPid: async () => m.listening,
    commandOf: async () => m.command,
    kill: async (pid) => {
      m.killed.push(pid);
      m.listening = undefined;
      m.up = false;
    },
    spawnBridge: () => {
      m.started++;
      if (m.startWorks) {
        m.listening = 5151;
        m.up = true;
      }
    },
    wait: async () => undefined,
  };
  return { m, control: createBridgeControl(deps) };
}

describe('M36 bridge status and control', () => {
  it('M36-01 status says running with the jobs it knows', async () => {
    const { control } = machine();
    expect(await control.status()).toEqual({ state: 'running', jobs: ['map-assist'] });
  });

  it('M36-02 status says stopped when nothing answers', async () => {
    const { control } = machine({ up: false, listening: undefined });
    expect(await control.status()).toEqual({ state: 'stopped', jobs: [] });
  });

  it('M36-03 start launches the bridge once and reports running', async () => {
    const { m, control } = machine({ up: false, listening: undefined });
    const r = await control.start();
    expect(r.state).toBe('running');
    expect(m.started).toBe(1);
  });

  it('M36-04 start while running does nothing', async () => {
    const { m, control } = machine();
    const r = await control.start();
    expect(r.state).toBe('running');
    expect(m.started).toBe(0);
  });

  it('M36-05 start that never comes up says so', async () => {
    const { control } = machine({ up: false, listening: undefined, startWorks: false });
    const r = await control.start();
    expect(r.state).toBe('stopped');
    expect(r.message).toMatch(/did not start/i);
  });

  it('M36-06 restart stops our bridge and starts a new one', async () => {
    const { m, control } = machine();
    const r = await control.restart();
    expect(m.killed).toEqual([4242]);
    expect(m.started).toBe(1);
    expect(r.state).toBe('running');
  });

  it('M36-07 restart never kills a process that is not the bridge', async () => {
    const { m, control } = machine({ command: '/usr/bin/some-database --port 5174' });
    const r = await control.restart();
    expect(m.killed).toEqual([]);
    expect(m.started).toBe(0);
    expect(r.message).toMatch(/not the Claude bridge/i);
  });

  it('M36-08 restart with nothing listening just starts', async () => {
    const { m, control } = machine({ up: false, listening: undefined });
    const r = await control.restart();
    expect(m.killed).toEqual([]);
    expect(r.state).toBe('running');
  });

  it('M36-09 two restarts at once run one restart', async () => {
    const { m, control } = machine();
    await Promise.all([control.restart(), control.restart()]);
    expect(m.started).toBe(1);
  });
});

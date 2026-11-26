/**
 * Start, stop and restart of the local bridge for the dev server. Pure logic over injected machine access, so it can be
 * tested without processes. It only ever touches a process that is the bridge itself, and only these fixed actions.
 */
export interface BridgeControlDeps {
  /** Asks the bridge on its port; `ok: false` when nothing answers. */
  probe: () => Promise<{ ok: true; jobs: string[] } | { ok: false }>;
  /** Process id that listens on the bridge port, if any. */
  listeningPid: () => Promise<number | undefined>;
  /** Command line of a process. */
  commandOf: (pid: number) => Promise<string>;
  kill: (pid: number) => Promise<void>;
  /** Starts a new bridge in the background and returns at once. */
  spawnBridge: () => void;
  wait: (ms: number) => Promise<void>;
}

export interface BridgeState {
  state: 'running' | 'stopped';
  jobs: string[];
  message?: string;
}

/**
 * A process counts as the bridge when it runs `start.mjs` and its working folder is the bridge's own folder. The text is
 * the command line followed by the working folder.
 */
export const isBridgeCommand = (command: string): boolean => /start\.mjs[\s\S]*apps\/cli-bridge/.test(command);

export function createBridgeControl(deps: BridgeControlDeps) {
  let busy: Promise<BridgeState> | undefined;

  async function status(): Promise<BridgeState> {
    const p = await deps.probe();
    return p.ok ? { state: 'running', jobs: p.jobs } : { state: 'stopped', jobs: [] };
  }

  async function waitUntilUp(): Promise<BridgeState> {
    for (let i = 0; i < 20; i++) {
      const s = await status();
      if (s.state === 'running') return s;
      await deps.wait(250);
    }
    return { state: 'stopped', jobs: [], message: 'The bridge did not start. See the bridge log.' };
  }

  async function startNow(): Promise<BridgeState> {
    const s = await status();
    if (s.state === 'running') return s;
    deps.spawnBridge();
    return waitUntilUp();
  }

  async function restartNow(): Promise<BridgeState> {
    const pid = await deps.listeningPid();
    if (pid !== undefined) {
      if (!isBridgeCommand(await deps.commandOf(pid))) {
        return { state: (await status()).state, jobs: [], message: 'Something else uses the bridge port, and it is not the Claude bridge. It was left alone.' };
      }
      await deps.kill(pid);
      for (let i = 0; i < 20 && (await status()).state === 'running'; i++) await deps.wait(100);
    }
    return startNow();
  }

  // One action at a time: a second click while the first runs joins it instead of starting another.
  const once = (f: () => Promise<BridgeState>) => async (): Promise<BridgeState> => {
    if (busy) return busy;
    busy = f().finally(() => {
      busy = undefined;
    });
    return busy;
  };

  return { status, start: once(startNow), restart: once(restartNow) };
}

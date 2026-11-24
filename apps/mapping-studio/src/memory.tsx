import {
  decodeMemory,
  emptyMemory,
  encodeMemory,
  learnFromProject,
  type LearnResult,
  type MemoryStore,
} from '@mms/studio-model';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useStudio } from './context';
import { useOptionalWorkspace } from './workspace';

export interface MemoryStores {
  customer: MemoryStore;
  general: MemoryStore;
}

const KEY = (layer: 'customer' | 'general'): string => `mms.memory.${layer}`;

function browserRead(layer: 'customer' | 'general'): string | undefined {
  try {
    return window.localStorage.getItem(KEY(layer)) ?? undefined;
  } catch {
    return undefined;
  }
}
function browserWrite(layer: 'customer' | 'general', text: string): void {
  try {
    window.localStorage.setItem(KEY(layer), text);
  } catch {
    /* storage not available: the memory still works for this session */
  }
}

/**
 * The learning memory (two layers). With a workspace it lives in the workspace folder as plain files
 * (`_memory/memory.json` and `<customer>/memory.json`); in classic mode it stays in this browser.
 * A file that cannot be read is ignored (an empty memory), never a crash.
 */
export function useMemory() {
  const ws = useOptionalWorkspace();
  const { state } = useStudio();
  const [stores, setStores] = useState<MemoryStores>({
    customer: emptyMemory('customer'),
    general: emptyMemory('general'),
  });
  const [error, setError] = useState<string | undefined>();
  const ref = useRef(stores);
  useEffect(() => {
    ref.current = stores;
  });
  const objectKey = ws?.open ? `${ws.open.customerFolder}/${ws.open.objectFolder}` : 'classic';

  useEffect(() => {
    let live = true;
    void (async () => {
      const read = async (layer: 'customer' | 'general'): Promise<MemoryStore> => {
        const text = ws ? await ws.readMemory(layer) : browserRead(layer);
        if (text === undefined) return emptyMemory(layer);
        const r = decodeMemory(text);
        return r.ok && r.store.layer === layer ? r.store : emptyMemory(layer);
      };
      const next = { customer: await read('customer'), general: await read('general') };
      if (live) setStores(next);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectKey]);

  /** Records the approved mappings of the open project. */
  const remember = useCallback(async (): Promise<LearnResult | undefined> => {
    const entity = state.project.businessEntity || state.project.name;
    const r = learnFromProject(ref.current, state.project, entity, new Date().toISOString());
    setStores({ customer: r.customer, general: r.general });
    setError(undefined);
    for (const layer of ['customer', 'general'] as const) {
      const text = encodeMemory(r[layer]);
      if (ws) {
        const w = await ws.writeMemory(layer, text);
        if (!w.ok) {
          setError(w.message);
          return r;
        }
      } else browserWrite(layer, text);
    }
    return r;
  }, [state.project, ws]);

  return { stores, remember, error };
}

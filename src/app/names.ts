import { useMemo } from 'react';
import type { WorkspaceSnapshot } from '../domain/types';

export function useNames(s: WorkspaceSnapshot | null) {
  return useMemo(() => {
    const a = new Map(s?.actions.map((x) => [x.id, x.title]) ?? []);
    const o = new Map(s?.opportunities.map((x) => [x.id, x.title]) ?? []);
    return {
      action: (id: string) => a.get(id) ?? id,
      opp: (id: string) => o.get(id) ?? id,
      list: (ids: string[], kind: 'action' | 'opp') => ids.map((id) => (kind === 'action' ? a.get(id) : o.get(id)) ?? id).join(', '),
    };
  }, [s]);
}

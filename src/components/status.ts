import {
  Ban,
  CalendarX2,
  CircleCheck,
  CircleCheckBig,
  CircleDashed,
  CircleHelp,
  Lock,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import type { OpportunityStatus } from '../domain/types';

export interface StatusMeta {
  label: string;
  icon: LucideIcon;
  /** text/border colour classes — always paired with an icon and a word, never colour alone. */
  tone: string;
  help: string;
}

export const STATUS_META: Record<OpportunityStatus, StatusMeta> = {
  READY: { label: 'Ready', icon: CircleCheckBig, tone: 'text-accent border-accent/50 bg-accent/10', help: 'Requirements already met today.' },
  FEASIBLE: { label: 'Unlocked', icon: CircleCheck, tone: 'text-accent border-accent/40 bg-accent/5', help: 'Met on time by the optimal plan.' },
  CONDITIONAL: { label: 'Conditional', icon: TriangleAlert, tone: 'text-cond border-cond/50 bg-cond/10', help: 'Something is unconfirmed; excluded from the score.' },
  NOT_SELECTED: { label: 'Not selected', icon: CircleDashed, tone: 'text-ink/80 border-line bg-surface-2', help: 'Possible alone, but not in the best joint plan.' },
  BLOCKED: { label: 'Blocked', icon: Lock, tone: 'text-block border-block/50 bg-block/10', help: 'Not reachable in this model with these resources.' },
  INELIGIBLE: { label: 'Ineligible', icon: Ban, tone: 'text-muted border-line bg-surface-2', help: 'Marked ineligible; never counted.' },
  EXPIRED: { label: 'Expired', icon: CalendarX2, tone: 'text-muted border-line bg-surface-2', help: 'Deadline already passed.' },
  UNKNOWN: { label: 'Unknown', icon: CircleHelp, tone: 'text-muted border-line bg-surface-2', help: 'Search incomplete: not proven either way.' },
};

export const money = (n: number) => `${n.toLocaleString('en-US')} MRU`;
export const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
export const signed = (n: number, unit: 'MRU' | 'd') => (unit === 'MRU' ? `+${n.toLocaleString('en-US')} MRU` : `+${n} day${n === 1 ? '' : 's'}`);

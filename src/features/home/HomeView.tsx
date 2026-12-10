import { Cloud, CloudOff, FilePlus2, FlaskConical, Sparkles, Trash2 } from 'lucide-react';
import { useAuth } from '../../app/auth';
import { go } from '../../app/router';
import { useWorkspace, type ScenarioId, type Source } from '../../app/workspace';
import type { WorkspaceListItem } from '../../application/ports';
import { ConfirmButton, Empty, Notice, SectionTitle } from '../../components/ui';

const SCENARIOS: { id: ScenarioId; title: string; desc: string; icon: typeof Sparkles }[] = [
  { id: 'golden', title: 'Golden scenario', desc: '4 actions, 5 opportunities — the reference demo with known answers.', icon: Sparkles },
  { id: 'showcase', title: 'Showcase', desc: '3 weeks, distinct deadlines, an OR alternative, blocked and conditional cases.', icon: FlaskConical },
  { id: 'blank', title: 'Blank workspace', desc: 'Start from your own opportunities.', icon: FilePlus2 },
];

export function HomeView() {
  const ws = useWorkspace();
  const auth = useAuth();

  const start = async (src: Source, id: ScenarioId) => {
    if (await ws.create(src, id)) go({ view: id === 'blank' ? 'studio' : 'lab' });
  };
  const openWs = async (src: Source, id: string) => {
    if (await ws.open(src, id)) go({ view: 'lab' });
  };

  return (
    <div className="mx-auto max-w-4xl space-y-8 py-4">
      <section>
        <SectionTitle eyebrow="Start" title="Create a workspace" />
        <div className="grid gap-3 sm:grid-cols-3">
          {SCENARIOS.map((s) => (
            <div key={s.id} className="card card-pad flex flex-col">
              <s.icon size={18} className="text-accent" aria-hidden="true" />
              <h3 className="mt-2 font-medium">{s.title}</h3>
              <p className="mt-1 flex-1 text-xs leading-relaxed text-muted">{s.desc}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button className="btn-ghost btn-sm" onClick={() => void start('demo', s.id)}>
                  <CloudOff size={13} aria-hidden="true" /> Local demo
                </button>
                {auth.session && (
                  <button className="btn-primary btn-sm" onClick={() => void start('cloud', s.id)}>
                    <Cloud size={13} aria-hidden="true" /> In cloud
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        {!auth.session && (
          <div className="mt-3">
            <Notice tone="info">
              Local demos stay in this browser and contain fictitious data only.{' '}
              {auth.available ? (
                <a className="link" href="#/auth">
                  Sign in
                </a>
              ) : (
                'Cloud mode is not configured in this build'
              )}
              {auth.available && ' to save workspaces in Supabase with row-level security.'}
            </Notice>
          </div>
        )}
      </section>

      {auth.session && <WsList title="Cloud workspaces" items={ws.list.cloud} src="cloud" onOpen={openWs} onDelete={(id) => void ws.remove('cloud', id)} />}
      <WsList title="Local demo workspaces (this browser)" items={ws.list.demo} src="demo" onOpen={openWs} onDelete={(id) => void ws.remove('demo', id)} />
    </div>
  );
}

function WsList({ title, items, src, onOpen, onDelete }: { title: string; items: WorkspaceListItem[]; src: Source; onOpen: (s: Source, id: string) => void; onDelete: (id: string) => void }) {
  return (
    <section>
      <SectionTitle eyebrow={src === 'cloud' ? 'Supabase' : 'localStorage'} title={title} />
      {items.length === 0 ? (
        <Empty icon={src === 'cloud' ? <Cloud size={22} /> : <CloudOff size={22} />} title="Nothing here yet">
          Create one above.
        </Empty>
      ) : (
        <ul className="divide-y divide-line rounded-2xl border border-line bg-surface/60">
          {items.map((w) => (
            <li key={w.id} className="flex items-center gap-3 px-4 py-3">
              <button className="min-w-0 flex-1 text-left" onClick={() => onOpen(src, w.id)}>
                <span className="block truncate font-medium hover:text-accent">{w.name}</span>
                <span className="num text-xs text-muted">
                  rev {w.revision} · {new Date(w.updatedAt).toLocaleString()}
                </span>
              </button>
              <ConfirmButton onConfirm={() => onDelete(w.id)} label={`Delete ${w.name}`}>
                <Trash2 size={14} aria-hidden="true" />
              </ConfirmButton>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

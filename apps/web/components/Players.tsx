'use client';

import type { ViewerState } from '@traitors/shared';
import { useLocal, useNow } from '@/lib/client';
import { roleStillHidden } from '@/lib/finale';
import { Avatar, Card, RoleBadge, StatusChip, Title } from './ui';

const LEVELS = [
  { label: '—', cls: 'bg-black/30 text-muted' },
  { label: 'Trust', cls: 'bg-emerald-900/50 text-emerald-200' },
  { label: 'Unsure', cls: 'bg-amber-900/50 text-amber-200' },
  { label: 'Suspect', cls: 'bg-orange-900/60 text-orange-200' },
  { label: 'Traitor!', cls: 'bg-blood/50 text-white' },
];

/** Roster with a private suspicion meter (stored only on this phone). */
export function Players({ s }: { s: ViewerState }) {
  const [sus, setSus] = useLocal<Record<string, number>>(`sus:${s.game.code}:${s.me?.id ?? ''}`, {});
  const now = useNow();
  const order = { alive: 0, approved: 0, pending: 1, banished: 2, murdered: 2, removed: 3 } as Record<string, number>;
  const list = [...s.players].sort((a, b) => (order[a.publicStatus] ?? 9) - (order[b.publicStatus] ?? 9));
  return (
    <Card>
      <Title sub="Tap the meter to track your suspicions. Only you can see it.">Players</Title>
      <ul className="flex flex-col gap-2">
        {list.map((p) => {
          const level = sus[p.id] ?? 0;
          const out = p.publicStatus !== 'alive' && p.publicStatus !== 'approved' && p.publicStatus !== 'pending';
          return (
            <li key={p.id} className="flex items-center gap-3 rounded-xl bg-black/20 p-2">
              <Avatar p={p} size={40} dim={out} />
              <div className="min-w-0 flex-1">
                <p className={`truncate ${out ? 'text-muted line-through' : ''}`}>
                  {p.name}
                  {p.isHost ? ' 👑' : ''}
                  {p.id === s.me?.id ? ' (you)' : ''}
                </p>
                <div className="mt-0.5 flex items-center gap-1.5">
                  <StatusChip status={p.publicStatus} inactive={p.inactive} />
                  {/* During the finale's reveal, roles not yet turned over at the table stay hidden here too. */}
                  <RoleBadge role={roleStillHidden(s, p.id, now) && p.id !== s.me?.id ? null : p.revealedRole} />
                </div>
              </div>
              {p.id !== s.me?.id && !out ? (
                <button
                  className={`min-h-[44px] w-20 rounded-lg text-xs font-semibold ${LEVELS[level]!.cls}`}
                  onClick={() => setSus({ ...sus, [p.id]: (level + 1) % LEVELS.length })}
                  aria-label={`Suspicion of ${p.name}: ${LEVELS[level]!.label}`}
                >
                  {LEVELS[level]!.label}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export function Notes({ s }: { s: ViewerState }) {
  const [text, setText] = useLocal<string>(`notes:${s.game.code}:${s.me?.id ?? ''}`, '');
  return (
    <Card>
      <Title sub="Private to this phone.">Notes</Title>
      <textarea
        className="input min-h-[55dvh] font-mono"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Who said what, who voted for whom, who went quiet…"
      />
    </Card>
  );
}

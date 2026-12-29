'use client';

import { useState } from 'react';
import type { ShortlistView, ViewerState } from '@traitors/shared';
import type { GameHook } from '@/lib/client';
import { Avatar, Card, Title, toast } from './ui';

/**
 * The murder shortlist: the winning team of the shortlist mission names three
 * players; that night the traitors may only murder one of them, and shields
 * don't count. Everyone sees the names once they're set; only the team sees
 * each other's picks while choosing.
 */
export function ShortlistCard({ s, g, openChannel }: { s: ViewerState; g: GameHook; openChannel: (id: string) => void }) {
  const sl = s.shortlist;
  if (!sl || sl.status === 'used') return null;
  const name = (id: string) => s.players.find((p) => p.id === id);
  if (sl.status === 'set' && sl.names) {
    return (
      <Card className="border-traitor/50">
        <Title
          sub={
            sl.activeTonight
              ? 'Tonight the traitors must murder one of these three. Shields don’t count.'
              : 'Tonight, after the round table, the traitors must murder one of these three. Shields don’t count. If one of them is banished, the traitors choose from the others.'
          }
        >
          🎯 The murder shortlist
        </Title>
        <div className="flex flex-wrap gap-3">
          {sl.names.map((id) => {
            const p = name(id);
            return p ? (
              <span key={id} className="flex items-center gap-1.5">
                <Avatar p={p} size={32} dim={p.publicStatus !== 'alive'} /> {p.name}
              </span>
            ) : null;
          })}
        </div>
        <p className="mt-2 text-xs text-muted">
          Chosen by Team {sl.teamName}
          {sl.method === 'fallback' ? ', who couldn’t agree, so the most-picked names were used.' : '.'}
        </p>
      </Card>
    );
  }
  if (!sl.picks) {
    return (
      <Card className="border-traitor/40">
        <Title sub="They won the mission. They are choosing three players for the murder shortlist: tonight, after the round table, the traitors must murder one of them. Shields won’t count.">
          🎯 Team {sl.teamName} is choosing the murder shortlist
        </Title>
      </Card>
    );
  }
  return <ShortlistPicker s={s} sl={sl} g={g} openChannel={openChannel} />;
}

function ShortlistPicker({ s, sl, g, openChannel }: { s: ViewerState; sl: ShortlistView; g: GameHook; openChannel: (id: string) => void }) {
  const me = s.me!.id;
  const mine = sl.picks?.[me] ?? [];
  const [draft, setDraft] = useState<string[] | null>(null);
  const sel = draft ?? mine;
  const [busy, setBusy] = useState(false);
  const alive = s.players.filter((p) => p.publicStatus === 'alive');
  const need = Math.min(3, alive.length);
  const toggle = (id: string) => setDraft(sel.includes(id) ? sel.filter((x) => x !== id) : sel.length < need ? [...sel, id] : sel);
  const submit = async () => {
    setBusy(true);
    const r = await g.act({ type: 'SubmitShortlist', targetIds: sel });
    setBusy(false);
    if (!r.ok) toast(r.error);
    else setDraft(null);
  };
  const key = (x: string[]) => [...x].sort().join(',');
  const saved = key(sel) === key(mine) && mine.length === need;
  return (
    <Card className="border-traitor/60">
      <Title
        sub={`Your team won. Choose ${need} players for the murder shortlist: tonight, after the round table, the traitors must murder one of them, and shields won’t count. All of you must pick the same ${need}. If you don’t agree by nightfall, the most-picked names are used.`}
      >
        🎯 Choose the murder shortlist
      </Title>
      <button className="btn btn-ghost mb-3 w-full py-1 text-sm" onClick={() => openChannel(`team:${sl.teamId}`)}>
        Agree it in team chat →
      </button>
      <div className="grid grid-cols-3 gap-2">
        {alive.map((p) => {
          const on = sel.includes(p.id);
          const backers = sl.memberIds.filter((m) => sl.picks?.[m]?.includes(p.id) && m !== me);
          return (
            <button
              key={p.id}
              disabled={!sl.canPick}
              onClick={() => toggle(p.id)}
              className={`flex min-h-[88px] flex-col items-center justify-center gap-1 rounded-xl border p-2 transition ${on ? 'border-traitor bg-traitor/20' : 'border-edge bg-black/20'}`}
              aria-pressed={on}
            >
              <Avatar p={p} size={36} />
              <span className="line-clamp-1 text-sm">{p.name}</span>
              {backers.length ? (
                <span className="flex gap-0.5">
                  {backers.map((m) => {
                    const b = s.players.find((x) => x.id === m);
                    return b ? <Avatar key={m} p={b} size={14} /> : null;
                  })}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-muted">Small faces show which teammates picked whom.</p>
      {sl.canPick ? (
        <button className="btn btn-blood mt-3 w-full" disabled={busy || sel.length !== need || saved} onClick={submit}>
          {saved ? '✓ Your picks are in' : sel.length === need ? 'Submit these names' : `Pick ${need - sel.length} more`}
        </button>
      ) : null}
    </Card>
  );
}

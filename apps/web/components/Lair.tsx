'use client';

import type { ViewerState } from '@traitors/shared';
import type { GameHook } from '@/lib/client';
import { ChatPane } from './Chat';
import { Avatar, Card, PlayerPicker, Title, toast } from './ui';

/** The traitors' lair: partners, night picks with live consensus, and the traitors' chat. */
export function Lair({ s, g }: { s: ViewerState; g: GameHook }) {
  const lair = s.lair!;
  const byId = (id: string | null) => (id ? s.players.find((p) => p.id === id) : undefined);
  const night = lair.night;

  async function pick(kind: 'murder' | 'recruit', targetId: string) {
    if (night?.recruitOnly) {
      // The last traitor's letter goes out the moment they choose.
      if (!confirm(`Send the ultimatum to ${byId(targetId)?.name}? It goes now, and you can’t take it back.`)) return;
      const r = await g.act({ type: 'SubmitNightPick', kind, targetId });
      if (!r.ok) toast(r.error);
      return;
    }
    const current = night?.picks[kind][s.me!.id] ?? null;
    const r = await g.act({ type: 'SubmitNightPick', kind, targetId: current === targetId ? null : targetId });
    if (!r.ok) toast(r.error);
  }

  const picker = (kind: 'murder' | 'recruit') => {
    if (!night) return null;
    // Recruits can be any living Faithful; murders may be narrowed to tonight's shortlist.
    const targets = s.players.filter((p) => (kind === 'murder' ? night.murderTargets.includes(p.id) : p.publicStatus === 'alive' && !lair.traitorIds.includes(p.id)));
    // Show every traitor's current pick on each target.
    const all: Record<string, React.ReactNode> = {};
    for (const p of targets) {
      const who = Object.entries(night.picks[kind])
        .filter(([, t]) => t === p.id)
        .map(([tid]) => byId(tid))
        .filter(Boolean);
      if (who.length)
        all[p.id] = (
          <span className="flex gap-0.5">
            {who.map((w) => (
              <Avatar key={w!.id} p={w!} size={16} />
            ))}
          </span>
        );
    }
    const consensus = night.consensus[kind];
    return (
      <div className="mt-3">
        <PlayerPicker players={targets} selected={night.picks[kind][s.me!.id] ?? null} onPick={(id) => pick(kind, id)} disabled={!lair.canAct} marks={all} />
        <p className={`mt-2 rounded-lg p-2 text-center text-sm ${consensus ? 'bg-traitor/25 text-traitor' : 'bg-black/30 text-muted'}`}>
          {consensus
            ? `You all agree on ${byId(consensus)?.name}. It happens when the night ends.`
            : 'No agreement yet. If you don’t all pick the same person, nothing happens.'}
        </p>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <Card className="border-traitor/40">
        <Title sub={lair.canAct ? 'The lair. Only traitors can see this.' : 'The lair. You were banished, but you can still read it.'}>Diary</Title>
        <div className="flex flex-wrap gap-3">
          {lair.traitorIds.map((id) => {
            const p = byId(id);
            return p ? (
              <span key={id} className="flex items-center gap-1.5 text-sm">
                <Avatar p={p} size={28} dim={p.publicStatus !== 'alive'} /> {p.name}
                {p.publicStatus !== 'alive' ? <span className="text-xs text-muted">({p.publicStatus})</span> : null}
              </span>
            ) : null;
          })}
        </div>
      </Card>
      {lair.lastBlocked && !night ? (
        <Card className="border-traitor/40">
          <Title sub="They held a shield from a mission. Nobody else knows the murder was blocked.">
            Last night {byId(lair.lastBlocked.targetId)?.name ?? 'your target'} survived
          </Title>
        </Card>
      ) : null}
      {night && !night.recruitOnly ? (
        <Card className="border-traitor/40">
          <Title
            sub={
              night.shortlistOnly
                ? 'Tonight you may only murder someone on the murder shortlist, and shields don’t count. Pick together; tap again to clear.'
                : 'Pick together. Tap again to clear your pick. Nothing happens until the night ends.'
            }
          >
            Tonight’s murder
          </Title>
          {picker('murder')}
        </Card>
      ) : null}
      {night?.recruitOnly ? (
        <Card className="border-traitor/60">
          <Title sub="Tonight there is no murder. Choose one Faithful to recruit: they get your ultimatum at once (join you, or be murdered tonight). The night doesn’t end until they answer. If you don’t choose, the game chooses for you when the night ends.">
            You are the last traitor
          </Title>
          {night.ultimatum ? (
            <p
              className={`mt-3 rounded-lg p-3 text-center text-sm ${night.ultimatum.status === 'pending' ? 'bg-black/30' : night.ultimatum.status === 'joined' ? 'bg-traitor/25 text-traitor' : 'bg-black/40 text-muted'}`}
            >
              {night.ultimatum.status === 'pending'
                ? `Your letter has gone to ${byId(night.ultimatum.targetId)?.name}. Waiting for their answer…`
                : night.ultimatum.status === 'joined'
                  ? `${byId(night.ultimatum.targetId)?.name} accepted. They are one of you now.`
                  : `${byId(night.ultimatum.targetId)?.name} refused. They will not see the morning.`}
            </p>
          ) : (
            picker('recruit')
          )}
        </Card>
      ) : night?.recruitEnabled ? (
        <Card className="border-traitor/40">
          <Title sub="Also choose one Faithful to invite into the lair. They will decide in the morning.">Recruit</Title>
          {picker('recruit')}
        </Card>
      ) : null}
      {!night ? <p className="text-center text-sm text-muted">Murders are chosen here at night. Plot in the chat below.</p> : null}
      <Card>
        <ChatPane s={s} g={g} channel="traitors" compact />
      </Card>
    </div>
  );
}

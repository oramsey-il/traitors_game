'use client';

import { useState } from 'react';
import type { ViewerState } from '@traitors/shared';
import { MISSION_CATALOGUE, stepLabel } from '@traitors/engine';
import type { GameHook } from '@/lib/client';
import { Avatar, Card, StatusChip, Title, toast } from './ui';
import { TableAccess } from './TableAccess';

type Cfg = Record<string, any>;

export function Lobby({ s, g }: { s: ViewerState; g: GameHook }) {
  const lobby = s.lobby!;
  const isHost = !!s.me?.isHost;
  const approved = s.players.filter((p) => p.publicStatus === 'approved');
  const pending = s.players.filter((p) => p.publicStatus === 'pending');
  const blocking = lobby.viability.warnings.filter((w) => w.blocking);
  const [starting, setStarting] = useState(false);
  const link = typeof window !== 'undefined' ? `${window.location.origin}/g/${s.game.code}` : '';

  async function start() {
    setStarting(true);
    const r = await g.host({ type: 'StartGame' });
    setStarting(false);
    if (!r.ok) toast(r.error);
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <p className="text-xs uppercase tracking-[0.3em] text-muted">Game code</p>
        <div className="flex items-center justify-between">
          <p className="font-display text-4xl tracking-[0.2em] text-gold">{s.game.code}</p>
          <button
            className="btn btn-ghost text-sm"
            onClick={() => {
              void navigator.clipboard?.writeText(link);
              toast('Link copied');
            }}
          >
            Copy link
          </button>
        </div>
        {s.me?.publicStatus === 'pending' ? <p className="mt-3 rounded-lg bg-amber-900/40 p-3 text-sm">You’re in the queue. The host will let you in shortly.</p> : null}
      </Card>

      {isHost && pending.length > 0 ? (
        <Card>
          <Title>Waiting to join</Title>
          <ul className="flex flex-col gap-2">
            {pending.map((p) => (
              <li key={p.id} className="flex items-center gap-3">
                <Avatar p={p} size={36} />
                <span className="flex-1">{p.name}</span>
                <button className="btn btn-gold py-1 text-sm" onClick={async () => { const r = await g.host({ type: 'ApprovePlayer', playerId: p.id }); if (!r.ok) toast(r.error); }}>
                  Let in
                </button>
                <button className="btn btn-ghost py-1 text-sm" onClick={async () => { const r = await g.host({ type: 'RejectPlayer', playerId: p.id }); if (!r.ok) toast(r.error); }}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card>
        <Title sub={`${approved.length} in`}>Players</Title>
        <ul className="grid grid-cols-2 gap-2">
          {[...approved, ...(isHost ? [] : pending)].map((p) => (
            <li key={p.id} className="flex items-center gap-2 rounded-lg bg-black/20 p-2">
              <Avatar p={p} size={32} />
              <span className="line-clamp-1 flex-1 text-sm">
                {p.name}
                {p.isHost ? ' 👑' : ''}
              </span>
              {p.publicStatus === 'pending' ? <StatusChip status="pending" /> : null}
              {isHost && !p.isHost ? (
                <button className="text-xs text-muted" onClick={async () => { const r = await g.host({ type: 'RemovePlayer', playerId: p.id }); if (!r.ok) toast(r.error); }} aria-label={`Remove ${p.name}`}>
                  ✕
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>

      {isHost ? <TableAccess code={s.game.code} /> : null}

      {isHost ? <Settings key={JSON.stringify(lobby.config)} s={s} g={g} /> : null}

      <Card>
        <Title sub={`Plan for ${lobby.playerCount} players`}>The plan</Title>
        <PlanPreview s={s} />
        {lobby.viability.warnings.length ? (
          <ul className="mt-3 flex flex-col gap-1">
            {lobby.viability.warnings.map((w) => (
              <li key={w.code} className={`rounded-lg p-2 text-sm ${w.blocking ? 'bg-blood/30' : 'bg-amber-900/30'}`}>
                {w.blocking ? '⛔ ' : '⚠️ '}
                {w.message}
              </li>
            ))}
          </ul>
        ) : null}
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-muted">Survivors if every banishment hits a Faithful and every murder lands</summary>
          <table className="mt-2 w-full text-left">
            <tbody>
              {lobby.viability.table.map((r, i) => (
                <tr key={i} className="border-t border-edge/60">
                  <td className="py-1">{r.label}</td>
                  <td className="py-1 text-right">{r.alive} alive</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </Card>

      {isHost ? (
        <button className="btn btn-gold sticky bottom-20 text-lg" onClick={start} disabled={starting || blocking.length > 0 || approved.length < 5}>
          {approved.length < 5 ? `Need ${5 - approved.length} more player${5 - approved.length === 1 ? '' : 's'}` : starting ? 'Starting…' : `Start the game with ${approved.length}`}
        </button>
      ) : (
        <p className="text-center text-sm text-muted">The host will start the game when everyone is here.</p>
      )}
    </div>
  );
}

function PlanPreview({ s }: { s: ViewerState }) {
  const plan = s.lobby!.plan;
  const groups = new Map<string, typeof plan>();
  for (const st of plan) {
    const key = s.game.oneDay ? `Round ${st.round ?? 1}` : `Day ${st.day}`;
    groups.set(key, [...(groups.get(key) ?? []), st]);
  }
  return (
    <ol className="flex flex-col gap-2">
      {[...groups.entries()].map(([label, steps]) => (
        <li key={label} className="rounded-lg bg-black/20 p-2">
          <p className="text-xs uppercase tracking-widest text-muted">{label}</p>
          <p className="text-sm">{steps.map((x) => stepLabel(x)).join(' → ')}</p>
        </li>
      ))}
    </ol>
  );
}

function Settings({ s, g }: { s: ViewerState; g: GameHook }) {
  const cfg = s.lobby!.config as Cfg;
  // Remounted (via key) whenever the saved config changes, so the draft resets.
  const [draft, setDraft] = useState<Cfg>(cfg);
  const dirty = JSON.stringify(draft) !== JSON.stringify(cfg);

  const set = (path: string[], value: unknown) => {
    setDraft((d) => {
      const next = structuredClone(d);
      let o: Cfg = next;
      for (const k of path.slice(0, -1)) o = o[k] ??= {};
      o[path[path.length - 1]!] = value;
      return next;
    });
  };

  async function save() {
    const next = structuredClone(draft);
    // Switching to/from a 1-day game resets format-dependent defaults.
    if (next.days !== cfg.days && (next.days === 1 || cfg.days === 1)) {
      delete next.schedule.mode;
      delete next.schedule.revoteMinutes;
      delete next.recruitment.offerTimeoutMinutes;
    }
    const r = await g.host({ type: 'EditConfig', config: next });
    if (!r.ok) toast(r.error);
    else toast('Settings saved');
  }

  const oneDay = draft.days === 1;
  return (
    <Card>
      <Title sub="Everything here can change until you start.">Settings</Title>
      <div className="grid grid-cols-2 gap-3 text-sm">
        <label className="col-span-2">
          Game name
          <input className="input mt-1" value={draft.name} maxLength={60} onChange={(e) => set(['name'], e.target.value)} />
        </label>
        <label>
          Days
          <select className="input mt-1" value={draft.days} onChange={(e) => set(['days'], Number(e.target.value))}>
            {Array.from({ length: 14 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {d === 1 ? '1 (one evening)' : d}
              </option>
            ))}
          </select>
        </label>
        <label>
          Traitors <span className="text-xs text-muted">(Auto keeps the number secret, even from you)</span>
          <select className="input mt-1" value={String(draft.traitors.count)} onChange={(e) => set(['traitors', 'count'], e.target.value === 'auto' ? 'auto' : Number(e.target.value))}>
            <option value="auto">Auto</option>
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        {oneDay ? (
          <label>
            Rounds
            <select className="input mt-1" value={String(draft.singleDay.rounds)} onChange={(e) => set(['singleDay', 'rounds'], e.target.value === 'auto' ? 'auto' : Number(e.target.value))}>
              <option value="auto">Auto</option>
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label>
            Start date (day 1)
            <input className="input mt-1" type="date" value={draft.schedule.startDate ?? ''} onChange={(e) => set(['schedule', 'startDate'], e.target.value || undefined)} />
          </label>
        )}
        <label>
          Pacing
          <select className="input mt-1" value={draft.schedule.mode} onChange={(e) => set(['schedule', 'mode'], e.target.value)}>
            <option value="player_paced">Player-paced (everyone taps Ready)</option>
            <option value="host_driven">Host-driven (deadlines as backup)</option>
            <option value="relative">Timed steps (minutes)</option>
            <option value="scheduled">Strict schedule</option>
          </select>
        </label>
        <label>
          Recruitment
          <select className="input mt-1" value={draft.recruitment.mode} onChange={(e) => set(['recruitment', 'mode'], e.target.value)}>
            <option value="last_traitor">When one traitor is left (ultimatum)</option>
            <option value="off">Off</option>
            {draft.recruitment.mode === 'after_murder' || draft.recruitment.mode === 'instead_of_murder' ? (
              <option value={draft.recruitment.mode}>Old: on a set night</option>
            ) : null}
          </select>
        </label>
        <label>
          If every traitor is out before the endgame
          <select className="input mt-1" value={draft.endgame.onAllTraitorsEliminated} onChange={(e) => set(['endgame', 'onAllTraitorsEliminated'], e.target.value)}>
            <option value="end">End the game</option>
            <option value="continue_games_only">Keep playing missions</option>
          </select>
        </label>
        {!oneDay ? (
          <label className="col-span-2 flex items-center gap-2">
            <input type="checkbox" checked={!!draft.nightOnDay1} onChange={(e) => set(['nightOnDay1'], e.target.checked)} /> Night on day 1
          </label>
        ) : null}
        <label className="col-span-2 flex items-center gap-2">
          <input type="checkbox" checked={!!draft.rehearsal.enabled} onChange={(e) => set(['rehearsal', 'enabled'], e.target.checked)} /> Fast timers (for trying it out alone with bots)
          {draft.rehearsal.enabled ? (
            <select className="input ml-2 w-28" value={draft.rehearsal.speed} onChange={(e) => set(['rehearsal', 'speed'], Number(e.target.value))}>
              {[2, 5, 10, 30].map((n) => (
                <option key={n} value={n}>
                  ×{n}
                </option>
              ))}
            </select>
          ) : null}
        </label>
        {draft.rehearsal.enabled ? (
          <p className="col-span-2 -mt-1 text-xs text-amber-300">
            Leave this off for real games, including the dress rehearsal. Even sped up, nights and votes last at least 1½ minutes and missions 3.
          </p>
        ) : null}
      </div>
      <fieldset className="mt-4 text-sm">
        <legend className="font-display text-lg text-gold">Missions</legend>
        <p className="text-xs text-muted">Tick the missions you want. With random order on, each game draws a fresh mix and fresh questions.</p>
        <div className="mt-2 flex flex-col gap-2">
          {MISSION_CATALOGUE.map((m) => {
            const pool: string[] = draft.miniGames.pool;
            const on = pool.includes(m.id);
            return (
              <label key={m.id} className="flex items-start gap-2 rounded-lg bg-black/20 p-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={on}
                  onChange={(e) => {
                    const next = e.target.checked ? [...pool, m.id] : pool.filter((x) => x !== m.id);
                    if (next.length) set(['miniGames', 'pool'], next);
                  }}
                />
                <span>
                  <b>{m.name}</b>
                  {m.inPerson ? <span className="ml-1 rounded bg-gold/20 px-1 text-[10px] text-gold">in person</span> : null}
                  <span className="block text-xs text-muted">{m.description}</span>
                </span>
              </label>
            );
          })}
        </div>
        <label className="mt-2 flex items-center gap-2">
          <input type="checkbox" checked={draft.advantages?.shields !== false} onChange={(e) => set(['advantages', 'shields'], e.target.checked)} /> Mission winners earn a
          secret shield against murder
        </label>
        <label className="mt-2 flex items-center gap-2">
          <input type="checkbox" checked={draft.advantages?.secretMissions !== false} onChange={(e) => set(['advantages', 'secretMissions'], e.target.checked)} /> Secret
          missions (1 or 2 each) that earn clues
        </label>
        <label className="mt-2 flex items-center gap-2">
          <input type="checkbox" checked={draft.advantages?.shortlist !== false} onChange={(e) => set(['advantages', 'shortlist'], e.target.checked)} /> Murder shortlist: the 3rd
          mission’s winners name three players, and after that night’s round table the traitors must murder one of them
        </label>
        <label className="mt-2 flex items-center gap-2">
          <input type="checkbox" checked={draft.briefings !== false} onChange={(e) => set(['briefings'], e.target.checked)} /> Launch pages: everyone reads the briefing and taps
          Ready before each mission and round table
        </label>
        <label className="mt-2 flex items-center gap-2">
          <input type="checkbox" checked={draft.theatre !== false} onChange={(e) => set(['theatre'], e.target.checked)} /> Theatre: discussion before voting, last words
          and a role reveal for the banished, and breakfast arrivals each morning
        </label>
        {oneDay ? (
          <>
            <label className="mt-2 flex items-center gap-2">
              <input type="checkbox" checked={!!draft.singleDay.captains} onChange={(e) => set(['singleDay', 'captains'], e.target.checked)} /> Captain trials: before each
              mission you run a challenge in the room and name the winner, who alone sees the mission and picks their own team
            </label>
            <label className="mt-2 block">
              Dinner night
              <select
                className="input mt-1"
                value={draft.singleDay.dinnerNight === null || draft.singleDay.dinnerNight === undefined ? '' : String(draft.singleDay.dinnerNight)}
                onChange={(e) => set(['singleDay', 'dinnerNight'], e.target.value === '' ? null : Number(e.target.value))}
              >
                <option value="">None</option>
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    Night {n} runs through dinner (no clock; you resume the game)
                  </option>
                ))}
              </select>
            </label>
            {draft.singleDay.dinnerNight ? (
              <label className="mt-2 flex items-center gap-2">
                <input type="checkbox" checked={!!draft.singleDay.returns} onChange={(e) => set(['singleDay', 'returns'], e.target.checked)} /> A knock at the door: before
                dinner, eliminated players come back (at most two) so that four reach the endgame. Their roles are dealt again in secret
              </label>
            ) : null}
          </>
        ) : null}
        <label className="mt-2 flex items-center gap-2">
          <input type="checkbox" checked={draft.miniGames.shuffle !== false} onChange={(e) => set(['miniGames', 'shuffle'], e.target.checked)} /> Random order (drawn when the game starts)
        </label>
      </fieldset>
      {dirty ? (
        <div className="mt-3 flex gap-2">
          <button className="btn btn-gold flex-1" onClick={save}>
            Save settings
          </button>
          <button className="btn btn-ghost" onClick={() => setDraft(cfg)}>
            Undo
          </button>
        </div>
      ) : null}
    </Card>
  );
}

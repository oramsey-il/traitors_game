'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { stepLabel } from '@traitors/engine';
import type { PublicPlayer, RoundtableView, ViewerState } from '@traitors/shared';
import { formatRemaining, useNow } from '@/lib/client';
import { sfx } from '@/lib/sound';
import { Avatar } from './ui';

/**
 * Table screen (section 12.6): a TV or laptop in the room. It is a public-only
 * viewer, so it shows exactly what everyone may see: countdowns, reveals,
 * announcements and the roster. Big type, no controls.
 */
export function TableScreen({ code, token }: { code: string; token: string }) {
  const [s, setS] = useState<ViewerState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [soundOn, setSoundOn] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSeq = useRef(0);
  const q = `t=${encodeURIComponent(token)}`;

  const refetch = useCallback(async () => {
    const res = await fetch(`/api/games/${code}/table?${q}`, { cache: 'no-store' }).catch(() => null);
    if (!res) return;
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      return setError(body.error ?? 'Could not load the game.');
    }
    const data = (await res.json()) as ViewerState;
    setOffset(new Date(data.serverNow).getTime() - Date.now());
    lastSeq.current = Math.max(lastSeq.current, data.lastSeq);
    setS(data);
  }, [code, q]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch of an external system (the game server)
    void refetch();
  }, [refetch]);

  const ready = !!s;
  useEffect(() => {
    if (!ready) return;
    const es = new EventSource(`/api/games/${code}/table/stream?${q}&since=${lastSeq.current}`);
    es.addEventListener('game', (msg) => {
      const e = JSON.parse((msg as MessageEvent).data) as { seq: number; type: string };
      lastSeq.current = Math.max(lastSeq.current, e.seq);
      if (soundOn) sfx.forEvent(e.type);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void refetch(), 150);
    });
    const poll = setInterval(() => void refetch(), 15_000);
    return () => {
      es.close();
      clearInterval(poll);
    };
  }, [ready, code, q, refetch, soundOn]);

  const now = useNow(offset);

  if (error) return <Centered>{error}</Centered>;
  if (!s) return <Centered>Loading…</Centered>;

  const step = s.game.steps[s.game.stepIndex];
  const remaining = s.game.closesAt && now ? new Date(s.game.closesAt).getTime() - now : null;
  const byId = (id: string | null) => (id ? s.players.find((p) => p.id === id) : undefined);
  const lobby = s.game.status === 'lobby';
  const night = s.step?.kind === 'NIGHT';

  return (
    <main className={`min-h-dvh p-8 transition-colors duration-1000 ${night ? 'bg-[#05060d]' : ''}`}>
      <header className="flex items-start justify-between gap-6">
        <div>
          <h1 className="font-display text-5xl text-gold">{s.game.name}</h1>
          <p className="mt-1 text-2xl text-muted">
            {lobby ? `Join with code ${s.game.code}` : `${s.game.oneDay ? `Round ${s.game.round ?? 1}` : `Day ${s.game.day}`} · ${step ? stepLabel(step) : ''}`}
            {s.game.paused ? ' · PAUSED' : ''}
          </p>
        </div>
        <div className="text-right">
          {remaining !== null && !s.game.paused && s.game.status === 'running' ? (
            <p className="font-mono text-6xl tabular-nums">
              {s.game.speed > 1 ? <span className="mr-3 align-middle text-2xl text-gold">⏩{s.game.speed}×</span> : null}
              {formatRemaining(remaining)}
            </p>
          ) : null}
          {!lobby ? (
            <p className="text-2xl text-muted">
              {s.game.aliveCount} alive
            </p>
          ) : null}
          <button className="mt-2 text-sm text-muted underline" onClick={() => setSoundOn((x) => !x)}>
            {soundOn ? 'Sound on' : 'Sound off'}
          </button>
        </div>
      </header>

      <section className="mt-10">
        <Stage s={s} byId={byId} now={now} />
      </section>
      {s.game.buzz && now && now - new Date(s.game.buzz.at).getTime() < 15_000 ? (
        <div className="flash fixed inset-0 z-50 flex items-center justify-center bg-ink/95 p-16 text-center">
          <p className="font-display text-7xl leading-tight text-gold">{s.game.buzz.card ?? 'Look up.'}</p>
        </div>
      ) : null}

      <section className="mt-12 grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-4">
        {s.players
          .filter((p) => p.publicStatus !== 'removed' && p.publicStatus !== 'pending')
          .map((p) => (
            <div key={p.id} className={`flex flex-col items-center gap-1 text-center ${p.publicStatus === 'alive' || lobby ? '' : 'opacity-40'}`}>
              <Avatar p={p} size={72} dim={!(p.publicStatus === 'alive' || lobby)} />
              <p className="text-xl">{p.name}</p>
              {p.publicStatus === 'banished' || p.publicStatus === 'murdered' ? (
                <p className="text-sm text-muted">
                  {p.publicStatus}
                  {p.revealedRole ? ` · ${p.revealedRole}` : ''}
                </p>
              ) : null}
            </div>
          ))}
      </section>
    </main>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <main className="grid min-h-dvh place-items-center p-8 text-center font-display text-3xl text-muted">{children}</main>;
}

function Stage({ s, byId, now }: { s: ViewerState; byId: (id: string | null) => PublicPlayer | undefined; now: number }) {
  if (s.game.status === 'lobby') {
    const origin = typeof window === 'undefined' ? '' : window.location.origin;
    return (
      <div className="text-center">
        <p className="text-3xl">Open {origin} on your phone</p>
        <p className="mt-4 font-mono text-8xl tracking-[0.3em] text-gold">{s.game.code}</p>
      </div>
    );
  }
  if (s.outcome) {
    return (
      <div className="text-center">
        <p className="font-display text-7xl text-gold">{s.outcome.winner === 'faithful' ? 'The Faithful win' : 'The Traitors win'}</p>
        <p className="mt-4 text-2xl text-muted">The traitors were {Object.entries(s.outcome.roles).filter(([, r]) => r.role === 'traitor' || r.originalRole === 'traitor').map(([id]) => byId(id)?.name).join(', ')}</p>
      </div>
    );
  }
  const st = s.step;
  switch (st?.kind) {
    case 'ROUNDTABLE':
      return <Roundtable rt={st} byId={byId} />;
    case 'NIGHT':
      return <p className="text-center font-display text-7xl text-muted">🌙 Night falls</p>;
    case 'MORNING': {
      const v = byId(st.victimId);
      return (
        <div className="text-center">
          {v ? (
            <>
              <div className="flex justify-center">
                <Avatar p={v} size={140} />
              </div>
              <p className="mt-4 font-display text-6xl">{v.name} was murdered</p>
              {v.revealedRole ? <p className="mt-2 text-3xl text-muted">They were {v.revealedRole === 'traitor' ? 'a traitor' : 'faithful'}</p> : null}
            </>
          ) : (
            <p className="font-display text-6xl">Everyone survived the night</p>
          )}
        </div>
      );
    }
    case 'MINIGAME': {
      if (st.phase === 'briefing' || !st.view) {
        return (
          <div className="text-center">
            <p className="text-3xl uppercase tracking-[0.3em] text-gold">Mission {st.ordinal}</p>
            <p className="mt-2 font-display text-7xl">{st.name}</p>
            <p className="mx-auto mt-6 max-w-5xl text-2xl leading-snug text-muted">{st.description}</p>
            <div className="mt-8 flex flex-wrap justify-center gap-6 text-2xl">
              {st.teams.map((t) => (
                <div key={t.id} className="rounded-2xl bg-panel px-5 py-3">
                  <p className="font-display text-3xl">{t.name}</p>
                  <p className="text-muted">{t.memberIds.map((id) => byId(id)?.name).filter(Boolean).join(', ')}</p>
                </div>
              ))}
            </div>
            {st.briefing ? (
              <p className="mt-8 text-3xl">
                {st.briefing.readyIds.length}/{st.briefing.requiredIds.length} ready
              </p>
            ) : null}
          </div>
        );
      }
      if (st.module === 'challenge') {
        const v = st.view as { title: string; instructions: string; seconds: number; timerEndsAt: string | null; results: Array<{ teamId: string; won: boolean | null }> };
        const left = v.timerEndsAt && now ? new Date(v.timerEndsAt).getTime() - now : null;
        return (
          <div className="text-center">
            <p className="font-display text-6xl text-gold">{v.title}</p>
            <p className="mx-auto mt-4 max-w-4xl text-3xl leading-snug">{v.instructions}</p>
            <p className="mt-8 font-mono text-[9rem] leading-none tabular-nums">{left === null ? formatRemaining(v.seconds * 1000) : left > 0 ? formatRemaining(left) : 'Time!'}</p>
            <div className="mt-6 flex flex-wrap justify-center gap-4 text-3xl">
              {v.results.map((r) => (
                <span key={r.teamId} className="rounded-2xl bg-panel px-5 py-2">
                  {st.teams.find((t) => t.id === r.teamId)?.name}: {r.won === null ? '…' : r.won ? 'won' : 'lost'}
                </span>
              ))}
            </div>
          </div>
        );
      }
      const summary = ((st.view as { summary?: Array<Record<string, unknown>> }).summary ?? []) as Array<Record<string, unknown> & { teamId: string }>;
      return (
        <div>
          <p className="font-display text-6xl">{st.name}</p>
          <div className="mt-6 grid grid-cols-[repeat(auto-fit,minmax(16rem,1fr))] gap-4">
            {st.teams.map((t) => {
              const sm = summary.find((x) => x.teamId === t.id);
              const res = st.result?.teams.find((x) => x.teamId === t.id);
              return (
                <div key={t.id} className="rounded-2xl bg-panel p-5">
                  <p className="font-display text-3xl text-gold">{t.name}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {t.memberIds.map((id) => {
                      const p = byId(id);
                      return p ? <Avatar key={id} p={p} size={44} /> : null;
                    })}
                  </div>
                  <p className="mt-3 text-2xl">{res ? (st.result?.winnerTeamId === t.id ? `🏆 ${res.score} points · a shield` : `${res.score} points`) : teamProgress(sm)}</p>
                </div>
              );
            })}
          </div>
        </div>
      );
    }
    case 'ENDGAME_DECISION':
      return (
        <div className="text-center">
          <p className="font-display text-6xl">End the game, or banish again?</p>
          {st.result ? (
            <p className="mt-6 text-4xl">
              {st.result.end} end · {st.result.cont} continue → <b className="text-gold">{st.result.decision === 'end' ? 'The game ends' : 'The game goes on'}</b>
            </p>
          ) : (
            <p className="mt-6 text-3xl text-muted">
              {st.votedIds.length}/{st.eligibleVoterIds.length} have decided
            </p>
          )}
        </div>
      );
    default:
      return <p className="text-center font-display text-5xl text-muted">{s.game.steps[s.game.stepIndex] ? stepLabel(s.game.steps[s.game.stepIndex]!) : ''}</p>;
  }
}

function teamProgress(sm: Record<string, unknown> | undefined): string {
  if (!sm) return '';
  if (sm.done === true) return 'Finished';
  if (typeof sm.percent === 'number') return `${sm.percent}%`;
  if (typeof sm.correct === 'number') return `${sm.correct}/${sm.answered} right`;
  if (typeof sm.points === 'number') return `${sm.points} points`;
  if (typeof sm.pool === 'number') return `Pool ${sm.pool}`;
  if (sm.solved === true) return 'Cracked';
  if (sm.failed === true) return 'Failed';
  if (typeof sm.attemptsLeft === 'number') return `${sm.attemptsLeft} tries left`;
  return '';
}

function Roundtable({ rt, byId }: { rt: RoundtableView; byId: (id: string | null) => PublicPlayer | undefined }) {
  const round = rt.rounds[rt.rounds.length - 1]!;
  if (rt.phase === 'briefing') {
    return (
      <div className="text-center">
        <p className="text-3xl uppercase tracking-[0.4em] text-gold">🕯️ Round table {rt.ordinal} 🕯️</p>
        <p className="mt-4 font-display text-7xl">{rt.isFinal || rt.endgameNext ? 'The final round table' : 'Take your seats'}</p>
        <p className="mt-6 text-3xl text-muted">The traitors are among you.</p>
        {rt.briefing ? (
          <p className="mt-8 text-3xl">
            {rt.briefing.readyIds.length}/{rt.briefing.requiredIds.length} seated
          </p>
        ) : null}
      </div>
    );
  }
  if (rt.phase === 'debate' || rt.phase === 'voting' || rt.phase === 'awaiting_reveal') {
    return (
      <div className="text-center">
        <p className="font-display text-6xl">{rt.phase === 'debate' ? 'The round table: discuss' : round.round > 1 ? 'Revote' : 'The round table'}</p>
        <p className="mt-6 text-3xl text-muted">
          {round.votedIds.length}/{rt.eligibleVoterIds.length} have voted
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {round.votedIds.map((id) => {
            const p = byId(id);
            return p ? <Avatar key={id} p={p} size={48} /> : null;
          })}
        </div>
      </div>
    );
  }
  const tally = new Map<string, number>();
  for (const v of round.revealed) if (v.targetId) tally.set(v.targetId, (tally.get(v.targetId) ?? 0) + 1);
  const max = Math.max(1, ...tally.values());
  const last = round.revealed.at(-1);
  return (
    <div className="grid grid-cols-2 gap-10">
      <div className="flex flex-col items-center justify-center">
        {last ? (
          <div key={round.revealed.length} className="flip-in flex items-center gap-6 rounded-3xl bg-panel p-8">
            {byId(last.voterId) ? <Avatar p={byId(last.voterId)!} size={96} /> : null}
            <span className="text-5xl text-muted">→</span>
            {byId(last.targetId) ? <Avatar p={byId(last.targetId)!} size={96} /> : <span className="text-3xl">no vote</span>}
          </div>
        ) : null}
        {rt.outcome ? (
          <p className="mt-8 text-center font-display text-5xl">
            {rt.outcome.banishedId ? `${byId(rt.outcome.banishedId)?.name} is banished` : 'Nobody is banished'}
            {rt.outcome.role ? <span className="block text-3xl text-muted">They were {rt.outcome.role === 'traitor' ? 'a traitor' : 'faithful'}</span> : null}
          </p>
        ) : (
          <p className="mt-6 text-2xl text-muted">
            {round.revealed.length}/{round.revealTotal ?? '?'} votes shown
          </p>
        )}
      </div>
      <ul className="flex flex-col gap-3">
        {[...tally.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([id, n]) => {
            const p = byId(id);
            return (
              <li key={id} className="flex items-center gap-3">
                {p ? <Avatar p={p} size={44} /> : null}
                <div className="h-10 rounded-lg bg-blood/70 transition-all duration-500" style={{ width: `${(n / max) * 70}%` }} />
                <span className="text-3xl">{n}</span>
              </li>
            );
          })}
      </ul>
    </div>
  );
}

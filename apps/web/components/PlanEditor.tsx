'use client';

import { useState } from 'react';
import { MISSION_CATALOGUE, stepLabel } from '@traitors/engine';
import type { StepKind, ViewerState } from '@traitors/shared';
import type { GameHook } from '@/lib/client';
import { Sheet, toast } from './ui';

type Item = { key: string; keep?: number; kind: StepKind; day: number; module: string | null; moduleChanged: boolean };

const ADDABLE: Array<{ label: string; kinds: StepKind[] }> = [
  { label: '+ Mission', kinds: ['MINIGAME'] },
  { label: '+ Round table', kinds: ['ROUNDTABLE'] },
  { label: '+ Night and morning', kinds: ['NIGHT', 'MORNING'] },
];

/**
 * Live plan editor (M3): reorder, remove or add upcoming steps and choose
 * missions. The server re-checks the plan rules and that enough players
 * would be left, using only the public traitor count.
 */
export function PlanEditor({ s, g, onClose }: { s: ViewerState; g: GameHook; onClose: () => void }) {
  const multiDay = !s.game.oneDay;
  const current = s.game.steps[s.game.stepIndex];
  const [items, setItems] = useState<Item[]>(() =>
    s.game.steps
      .filter((x) => x.idx > s.game.stepIndex && x.status === 'pending')
      .map((x) => ({ key: `k${x.idx}`, keep: x.idx, kind: x.kind, day: x.day, module: x.module, moduleChanged: false })),
  );
  const [busy, setBusy] = useState(false);

  const move = (i: number, d: -1 | 1) =>
    setItems((xs) => {
      const j = i + d;
      if (j < 0 || j >= xs.length) return xs;
      const next = xs.slice();
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  const remove = (i: number) => setItems((xs) => xs.filter((_, k) => k !== i));
  const update = (i: number, patch: Partial<Item>) => setItems((xs) => xs.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const add = (kinds: StepKind[]) =>
    setItems((xs) => {
      const end = xs.findIndex((x) => x.kind === 'ENDGAME_DECISION');
      const at = end === -1 ? xs.length : end;
      const day = (xs[at - 1] ?? current)?.day ?? 1;
      const fresh = kinds.map((kind) => ({ key: `n${Math.random().toString(36).slice(2)}${kind}`, kind, day, module: null, moduleChanged: false }));
      return [...xs.slice(0, at), ...fresh, ...xs.slice(at)];
    });

  async function save() {
    setBusy(true);
    const steps = items.map((x) =>
      x.keep !== undefined
        ? { keep: x.keep, ...(multiDay ? { day: x.day } : {}), ...(x.kind === 'MINIGAME' && x.moduleChanged ? { module: x.module } : {}) }
        : { kind: x.kind as 'MINIGAME', ...(multiDay ? { day: x.day } : {}), module: x.module },
    );
    const r = await g.host({ type: 'EditPlan', stepIndex: s.game.stepIndex, steps });
    setBusy(false);
    if (!r.ok) return toast(r.error);
    toast('Plan updated');
    onClose();
  }

  return (
    <Sheet open onClose={onClose} title="Upcoming steps">
      <p className="mb-2 text-xs text-muted">
        Now: {current ? stepLabel(current) : '—'}. Changes apply to everything after it. A night must be followed by a morning, and the endgame comes last.
      </p>
      <ul className="flex flex-col gap-2">
        {items.map((x, i) => (
          <li key={x.key} className="rounded-xl bg-black/30 p-2 text-sm">
            <div className="flex items-center gap-2">
              <span className="flex-1">
                {stepLabel({ kind: x.kind })}
                {x.keep === undefined ? <span className="ml-1 text-xs text-gold">new</span> : null}
              </span>
              {multiDay ? (
                <select className="input w-20 py-1 text-xs" value={x.day} onChange={(e) => update(i, { day: Number(e.target.value) })} aria-label="Day">
                  {Array.from({ length: Math.max(s.game.day + 6, x.day) }, (_, d) => d + 1)
                    .filter((d) => d >= s.game.day)
                    .map((d) => (
                      <option key={d} value={d}>
                        Day {d}
                      </option>
                    ))}
                </select>
              ) : null}
              <button className="btn btn-ghost px-2 py-1 text-xs" onClick={() => move(i, -1)} aria-label="Move up">
                ↑
              </button>
              <button className="btn btn-ghost px-2 py-1 text-xs" onClick={() => move(i, 1)} aria-label="Move down">
                ↓
              </button>
              <button className="btn btn-ghost px-2 py-1 text-xs text-blood" onClick={() => remove(i)} aria-label="Remove">
                ✕
              </button>
            </div>
            {x.kind === 'MINIGAME' ? (
              <select
                className="input mt-1 py-1 text-xs"
                value={x.moduleChanged || x.keep === undefined ? (x.module ?? '') : '__keep'}
                onChange={(e) => update(i, e.target.value === '__keep' ? { moduleChanged: false } : { module: e.target.value || null, moduleChanged: true })}
                aria-label="Mission"
              >
                {x.keep !== undefined ? <option value="__keep">{x.module ? MISSION_CATALOGUE.find((m) => m.id === x.module)?.name : 'Keep the surprise'}</option> : null}
                <option value="">Random from the pool</option>
                {MISSION_CATALOGUE.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.inPerson ? ' (in person)' : ''}
                  </option>
                ))}
              </select>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        {ADDABLE.map((a) => (
          <button key={a.label} className="btn btn-ghost px-3 py-1.5 text-xs" onClick={() => add(a.kinds)}>
            {a.label}
          </button>
        ))}
        {!items.some((x) => x.kind === 'ENDGAME_DECISION') ? (
          <button className="btn btn-ghost px-3 py-1.5 text-xs" onClick={() => add(['ENDGAME_DECISION'])}>
            + Endgame
          </button>
        ) : null}
      </div>
      <div className="mt-4 flex gap-2">
        <button className="btn btn-gold flex-1" disabled={busy} onClick={save}>
          Save plan
        </button>
        <button className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Sheet>
  );
}

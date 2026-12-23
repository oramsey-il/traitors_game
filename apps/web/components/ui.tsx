'use client';

import { useEffect, useState } from 'react';
import type { PublicPlayer, Role } from '@traitors/shared';

export function Avatar({ p, size = 40, dim = false }: { p: Pick<PublicPlayer, 'avatar' | 'name'>; size?: number; dim?: boolean }) {
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full"
      style={{ width: size, height: size, background: p.avatar.color, fontSize: size * 0.55, opacity: dim ? 0.4 : 1, filter: dim ? 'grayscale(1)' : undefined }}
    >
      {p.avatar.emoji}
    </span>
  );
}

export function RoleBadge({ role }: { role: Role | null }) {
  if (!role) return null;
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${role === 'traitor' ? 'bg-traitor/20 text-traitor' : 'bg-faithful/20 text-faithful'}`}
    >
      {role}
    </span>
  );
}

const STATUS_LABEL: Record<string, string> = {
  pending: 'Waiting',
  approved: 'In',
  alive: 'Alive',
  banished: 'Banished',
  murdered: 'Murdered',
  removed: 'Left',
};

export function StatusChip({ status, inactive }: { status: string; inactive?: boolean }) {
  const tone =
    status === 'banished' || status === 'murdered'
      ? 'bg-stone-700/60 text-stone-300'
      : status === 'pending'
        ? 'bg-amber-900/50 text-amber-200'
        : 'bg-emerald-900/40 text-emerald-200';
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] ${tone}`}>
      {STATUS_LABEL[status] ?? status}
      {inactive ? ' · away' : ''}
    </span>
  );
}

export function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <section className={`card p-4 ${className}`}>{children}</section>;
}

export function Title({ children, sub }: { children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="mb-3">
      <h2 className="font-display text-2xl text-gold">{children}</h2>
      {sub ? <p className="mt-1 text-sm text-muted">{sub}</p> : null}
    </div>
  );
}

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60" onClick={onClose} role="dialog" aria-modal aria-label={title}>
      <div className="card safe-bottom max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-b-none p-4 rise" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-display text-xl text-gold">{title}</h3>
          <button className="btn btn-ghost px-3 py-1" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

let toastSetter: ((m: string | null) => void) | null = null;
export function toast(message: string) {
  toastSetter?.(message);
}

export function Toaster() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    toastSetter = setMsg;
    return () => {
      toastSetter = null;
    };
  }, []);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 3500);
    return () => clearTimeout(t);
  }, [msg]);
  if (!msg) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex justify-center px-4" role="status">
      <div className="rise rounded-xl border border-edge bg-panel px-4 py-2 text-sm shadow-lg">{msg}</div>
    </div>
  );
}

export function PlayerPicker({
  players,
  selected,
  onPick,
  disabled,
  marks,
}: {
  players: PublicPlayer[];
  selected: string | null;
  onPick: (id: string) => void;
  disabled?: boolean;
  marks?: Record<string, React.ReactNode>;
}) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {players.map((p) => (
        <button
          key={p.id}
          disabled={disabled}
          onClick={() => onPick(p.id)}
          className={`flex min-h-[92px] flex-col items-center justify-center gap-1 rounded-xl border p-2 transition ${
            selected === p.id ? 'border-gold bg-gold/15' : 'border-edge bg-black/20'
          }`}
          aria-pressed={selected === p.id}
        >
          <Avatar p={p} size={40} />
          <span className="line-clamp-1 text-sm">{p.name}</span>
          {marks?.[p.id] ?? null}
        </button>
      ))}
    </div>
  );
}

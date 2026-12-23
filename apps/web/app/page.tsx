'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

export default function Home() {
  const router = useRouter();
  const [code, setCode] = useState('');
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-8 p-6 text-center">
      <div>
        <p className="text-xs uppercase tracking-[0.5em] text-muted">Trust no one</p>
        <h1 className="font-display mt-2 text-6xl text-gold">Traitors</h1>
        <p className="mt-3 text-sm text-muted">A game of murder, banishment and suspicion for friends, over one evening or a week.</p>
      </div>
      <form
        className="card flex w-full flex-col gap-3 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.length >= 4) router.push(`/g/${code}`);
        }}
      >
        <label className="text-left text-sm">
          Game code
          <input
            className="input mt-1 text-center font-mono text-2xl tracking-[0.4em] uppercase"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
            autoCapitalize="characters"
            autoComplete="off"
            placeholder="KQXM7P"
          />
        </label>
        <button className="btn btn-gold text-lg" disabled={code.length < 4}>
          Enter
        </button>
      </form>
      <a href="/admin" className="text-xs text-muted underline-offset-4 hover:underline">
        Create a game
      </a>
    </main>
  );
}

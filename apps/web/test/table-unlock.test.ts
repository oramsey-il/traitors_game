import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;

const { tableUnlock } = await import('../lib/table-unlock');
const { tableAccessOk } = await import('@traitors/server');

describe('table PIN unlock rate limit', () => {
  const game = { id: 'game-rl', tablePin: '4821', tableTokenHash: null };

  it('unlocks with the right PIN and refuses a wrong one', () => {
    const ok = tableUnlock(game, '4821', '10.0.0.1');
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(tableAccessOk(game, ok.token)).toBe(true);
    const bad = tableUnlock(game, '1111', '10.0.0.1');
    expect(bad).toMatchObject({ ok: false, status: 401 });
  });

  it('locks an address out of a game after 10 wrong PINs, even for the right PIN', () => {
    const ip = '10.0.0.2';
    for (let i = 0; i < 10; i++) expect(tableUnlock(game, '0000', ip)).toMatchObject({ ok: false, status: 401 });
    const locked = tableUnlock(game, '4821', ip);
    expect(locked).toMatchObject({ ok: false, status: 429 });
    if (!locked.ok) expect(locked.error).toMatch(/Too many wrong PINs/);
    // Other addresses, and the same address on another game, are unaffected.
    expect(tableUnlock(game, '4821', '10.0.0.3').ok).toBe(true);
    expect(tableUnlock({ ...game, id: 'game-other' }, '4821', ip).ok).toBe(true);
  });
});

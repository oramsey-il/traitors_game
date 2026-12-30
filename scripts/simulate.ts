/**
 * Run many random bot games through the engine and report outcomes.
 * Usage: pnpm sim [games=200]
 */
import { simulateGame } from '../packages/engine/test/simulate';

const games = Number(process.argv[2] ?? 200);
const stats = { finished: 0, blocked: 0, unfinished: 0, faithful: 0, traitors: 0, errors: 0, commands: 0 };
const reasons: Record<string, number> = {};
for (let seed = 1; seed <= games; seed++) {
  const players = 5 + (seed % 16);
  const days = 1 + (seed % 7);
  // Every third game is player-paced.
  const schedule = seed % 3 === 0 ? { schedule: { mode: 'player_paced' as const } } : {};
  const r = simulateGame({ seed, players, leakChecksEvery: 200, config: { name: 'Sim', days, rehearsal: { enabled: true, speed: 30 }, ...(days === 1 ? { singleDay: { captains: seed % 2 === 0, dinnerNight: seed % 3 === 0 ? 1 : null } } : {}), ...schedule } });
  stats.commands += r.commands;
  if (r.errors.length) {
    stats.errors++;
    console.error(`seed ${seed} (${players}p/${days}d):`, r.errors.slice(0, 3));
  }
  if (r.state.status === 'lobby') stats.blocked++;
  else if (r.finished) {
    stats.finished++;
    if (r.winner === 'faithful') stats.faithful++;
    else stats.traitors++;
    const reason = r.state.outcome?.reason ?? '?';
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  } else stats.unfinished++;
}
console.log(stats, reasons);
if (stats.errors || stats.unfinished) process.exit(1);

import { CHALLENGES, CHALLENGE_NOTES_FAITHFUL, CHALLENGE_NOTES_TRAITOR, type Challenge } from '../content/challenges';
import { pick, shuffle } from '../rng';
import { freshPick } from './common';
import type { MiniGameModule, ModuleEvent, ViewerInfo } from './types';

/**
 * In-person challenge shell (section 11.3.4). A physical challenge run by the
 * host. Phones show the instructions, a shared countdown and a private note:
 * faithful notes are helpful, traitors' notes are quiet sabotage, both in the
 * same voice. The host taps which teams won. The host's controls are
 * role-blind: they only record public outcomes.
 */

export interface ChallengeState {
  challengeId: string;
  seconds: number;
  successPot: number;
  timerEndsAt: string | null;
  results: Record<string, boolean | null>;
  notes: Record<string, { text: string; real: boolean }>;
  /** When the host marked each team: the tiebreak between teams that both won. */
  markedAt?: Record<string, string>;
}

const BY_ID = new Map<string, Challenge>(CHALLENGES.map((c) => [c.id, c]));

export const challenge: MiniGameModule<ChallengeState> = {
  id: 'challenge',
  name: 'In-person Challenge',
  description:
    'A physical challenge in the room, run by the host. Your phone shows the rules, the countdown and a private note. Some notes help your team; a traitor’s note tells them how to quietly spoil it.',
  tags: ['in_person'],
  minPlayers: 2,
  maxPlayers: 20,
  durationMinutes: { multiDay: 2 * 60, singleDay: 15 },
  teamSizeRange: [2, 6],

  setup(ctx) {
    const c = freshPick(CHALLENGES, 1, ctx.usedContent, (xs) => shuffle(xs, ctx.rng))[0]!;
    const notes: ChallengeState['notes'] = {};
    for (const p of ctx.participants) {
      notes[p.playerId] = p.canSabotage ? { text: pick(CHALLENGE_NOTES_TRAITOR, ctx.rng), real: true } : { text: pick(CHALLENGE_NOTES_FAITHFUL, ctx.rng), real: false };
    }
    return {
      challengeId: c.id,
      seconds: c.seconds,
      successPot: 20,
      timerEndsAt: null,
      results: Object.fromEntries(ctx.teams.map((t) => [t.id, null])),
      notes,
    };
  },

  playerView(state, viewer, teams) {
    const c = BY_ID.get(state.challengeId);
    return {
      title: c?.title ?? 'Challenge',
      instructions: c?.instructions ?? '',
      props: c?.props ?? '',
      seconds: state.seconds,
      timerEndsAt: state.timerEndsAt,
      results: teams.map((t) => ({ teamId: t.id, won: state.results[t.id] ?? null })),
      myNote: viewer ? (state.notes[viewer.playerId]?.text ?? null) : null,
      canJudge: !!viewer?.isHost,
    };
  },

  handleAction(state, viewer, action, ctx) {
    const a = action as { type?: unknown; teamId?: unknown; won?: unknown };
    if (!viewer.isHost) return { error: 'Only the host runs the challenge.' };
    const next = structuredClone(state);
    const events: ModuleEvent[] = [];
    if (a?.type === 'start_timer') {
      next.timerEndsAt = new Date(ctx.now.getTime() + state.seconds * 1000).toISOString();
      events.push({ type: 'MINIGAME_UPDATED', audience: { kind: 'public' }, payload: { timerEndsAt: next.timerEndsAt } });
      events.push({ type: 'SYNC_BUZZ', audience: { kind: 'public' }, payload: { at: ctx.now.toISOString(), reason: 'challenge', card: 'Go!' } });
    } else if (a?.type === 'result' && typeof a.teamId === 'string' && (typeof a.won === 'boolean' || a.won === null)) {
      if (!(a.teamId in next.results)) return { error: 'Unknown team.' };
      next.results[a.teamId] = a.won;
      // Marking order is the tiebreak: mark the team that finished first first.
      next.markedAt = { ...(next.markedAt ?? {}), [a.teamId]: ctx.now.toISOString() };
      events.push({ type: 'MINIGAME_UPDATED', audience: { kind: 'public' }, payload: { teamId: a.teamId, won: a.won } });
    } else return { error: 'Unknown action.' };
    return { state: next, events };
  },

  isDone(state) {
    return Object.values(state.results).every((r) => r !== null);
  },

  contentIds(state) {
    return [state.challengeId];
  },

  result(state) {
    const teams = Object.entries(state.results).map(([teamId, won]) => ({ teamId, success: !!won, score: won ? state.successPot : 0, finishedAt: state.markedAt?.[teamId] ?? null }));
    return { teams };
  },

  botAction(state, viewer: ViewerInfo, rng) {
    if (!viewer.isHost) return null;
    if (!state.timerEndsAt) return { type: 'start_timer' };
    const open = Object.entries(state.results).filter(([, r]) => r === null);
    if (!open.length || rng.int(3) !== 0) return null;
    return { type: 'result', teamId: open[0]![0], won: rng.int(2) === 0 };
  },

  perturb(state, viewerId, rng) {
    const p = structuredClone(state);
    for (const id of Object.keys(p.notes)) {
      if (id === viewerId) continue;
      p.notes[id] = rng.int(2) ? { text: pick(CHALLENGE_NOTES_TRAITOR, rng), real: true } : { text: pick(CHALLENGE_NOTES_FAITHFUL, rng), real: false };
    }
    return p;
  },
};

import type { Command } from './engine';
import { miniGameViewerInfo, murderTargets } from './engine';
import { getModule } from './minigames/registry';
import { type Rng, pick } from './rng';
import { type GameState, aliveFaithfulIds, aliveTraitorIds, alivePlayers, currentStep, inGame, isAlive, player, roleOf } from './state';

/**
 * A random but plausible action for a bot player, or null to wait.
 * Used by simulation tests and by the dev "bot fill" so one human can rehearse.
 */
export function botCommand(s: GameState, botId: string, rng: Rng): Command | null {
  if (s.status !== 'running') return null;
  const me = player(s, botId);
  if (!me || !inGame(me)) return null;
  const st = currentStep(s);
  if (!st) return null;
  const traitor = roleOf(s, botId) === 'traitor';

  const offer = s.offers.find((o) => o.targetId === botId && o.status === 'pending' && o.expiresAt);
  if (offer && isAlive(me)) return { type: 'RespondRecruitOffer', actorId: botId, offerId: offer.id, accept: rng.int(2) === 0 };

  const sl = s.shortlist;
  if (sl && sl.status === 'choosing' && sl.memberIds.includes(botId) && isAlive(me)) {
    const need = Math.min(3, alivePlayers(s).length);
    const mine = sl.picks[botId] ?? [];
    const others = sl.memberIds.filter((id) => id !== botId && (sl.picks[id]?.length ?? 0) === need);
    const lead = others.find((id) => !player(s, id)?.isBot) ?? others[0];
    const key = (x: string[]) => [...x].sort().join(',');
    if (lead && key(sl.picks[lead]!) !== key(mine)) return { type: 'SubmitShortlist', actorId: botId, targetIds: [...sl.picks[lead]!] };
    if (!lead && mine.length === 0) {
      let pool = alivePlayers(s).map((p) => p.id).filter((id) => id !== botId);
      if (traitor) pool = pool.filter((id) => roleOf(s, id) !== 'traitor');
      const picks: string[] = [];
      while (picks.length < need && pool.length) picks.push(pool.splice(rng.int(pool.length), 1)[0]!);
      if (picks.length) return { type: 'SubmitShortlist', actorId: botId, targetIds: picks };
    }
  }

  const briefing = (st.kind === 'MINIGAME' && s.minigame?.phase === 'briefing') || (st.kind === 'ROUNDTABLE' && s.roundtable?.phase === 'briefing');
  if (briefing) {
    const acks = s.acks[String(st.idx)] ?? [];
    return acks.includes(botId) ? null : { type: 'Ack', actorId: botId, stepIndex: st.idx };
  }

  switch (st.kind) {
    case 'INTRO':
    case 'RULES':
    case 'ROLE_REVEAL': {
      const acks = s.acks[String(st.idx)] ?? [];
      return acks.includes(botId) ? null : { type: 'Ack', actorId: botId, stepIndex: st.idx };
    }
    case 'ROUNDTABLE': {
      const rt = s.roundtable;
      if (!rt || rt.phase !== 'voting' || !isAlive(me)) return null;
      const r = rt.rounds[rt.rounds.length - 1]!;
      if (botId in r.votes && rng.int(10) !== 0) return null;
      let targets = (r.allowedTargets ?? alivePlayers(s).map((p) => p.id)).filter((id) => id !== botId && isAlive(player(s, id)!));
      if (traitor) {
        const faithful = targets.filter((id) => roleOf(s, id) !== 'traitor');
        if (faithful.length) targets = faithful;
      }
      if (targets.length === 0) return null;
      return { type: 'CastVote', actorId: botId, round: r.round, targetId: pick(targets, rng) };
    }
    case 'NIGHT': {
      if (!traitor || !isAlive(me) || !s.night) return null;
      const faithful = murderTargets(s);
      if (faithful.length === 0) return null;
      const partners = aliveTraitorIds(s).filter((id) => id !== botId);
      for (const kind of ['murder', 'recruit'] as const) {
        if (kind === 'recruit' && !s.night.recruitEnabled) continue;
        const mine = s.night.picks[kind][botId];
        // Follow a human partner's pick first, so a person playing traitor with bots leads the murder.
        const humanPick = partners.filter((id) => !player(s, id)?.isBot).map((id) => s.night!.picks[kind][id]).find((x) => x);
        const partnerPick = humanPick ?? partners.map((id) => s.night!.picks[kind][id]).find((x) => x);
        if (humanPick) {
          if (mine === humanPick) continue;
          return { type: 'SubmitNightPick', actorId: botId, kind, targetId: humanPick };
        }
        if (mine && (!partnerPick || partnerPick === mine)) continue;
        const target = partnerPick && rng.int(5) !== 0 ? partnerPick : pick(faithful, rng);
        if (target === mine) continue;
        return { type: 'SubmitNightPick', actorId: botId, kind, targetId: target };
      }
      return null;
    }
    case 'ENDGAME_DECISION': {
      const eg = s.endgame;
      if (!eg || eg.result || !isAlive(me) || botId in eg.votes) return null;
      return { type: 'CastEndgameVote', actorId: botId, choice: rng.int(10) < 7 ? 'END' : 'CONTINUE' };
    }
    case 'MINIGAME': {
      const mg = s.minigame;
      if (!mg || mg.status !== 'active') return null;
      const mod = getModule(mg.module);
      const vi = miniGameViewerInfo(s, botId);
      if (!vi || !mod.botAction) return null;
      const action = mod.botAction(mg.state, vi, rng);
      return action ? { type: 'MiniGameAction', actorId: botId, action } : null;
    }
    default:
      return null;
  }
}

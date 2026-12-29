import { challenge } from './challenge';
import { atlasRelay, historyRelay, quizRelay } from './quiz';
import { rareFinds } from './rare';
import { timeline } from './timeline';
import type { MiniGameModule } from './types';
import { vault } from './vault';
import { yearGuess } from './yearguess';

export const MINIGAMES: Record<string, MiniGameModule<any>> = {
  vault,
  quiz_relay: quizRelay,
  atlas_relay: atlasRelay,
  history_relay: historyRelay,
  rare_finds: rareFinds,
  timeline,
  year_guess: yearGuess,
  challenge,
};

export const AVAILABLE_MODULES = Object.keys(MINIGAMES);

/** Public catalogue for the lobby settings and plan preview. */
export const MISSION_CATALOGUE = Object.values(MINIGAMES).map((m) => ({ id: m.id, name: m.name, description: m.description, inPerson: !m.tags.includes('remote') }));

/** Unknown ids (e.g. the retired coin_pool in an old save) fall back to the vault. */
export function getModule(id: string): MiniGameModule<any> {
  return MINIGAMES[id] ?? vault;
}

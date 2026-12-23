import { challenge } from './challenge';
import { coinPool } from './coinpool';
import { atlasRelay, quizRelay } from './quiz';
import { rareFinds } from './rare';
import type { MiniGameModule } from './types';
import { vault } from './vault';

export const MINIGAMES: Record<string, MiniGameModule<any>> = {
  vault,
  quiz_relay: quizRelay,
  atlas_relay: atlasRelay,
  rare_finds: rareFinds,
  coin_pool: coinPool,
  challenge,
};

export const AVAILABLE_MODULES = Object.keys(MINIGAMES);

/** Public catalogue for the lobby settings and plan preview. */
export const MISSION_CATALOGUE = Object.values(MINIGAMES).map((m) => ({ id: m.id, name: m.name, description: m.description, inPerson: !m.tags.includes('remote') }));

export function getModule(id: string): MiniGameModule<any> {
  return MINIGAMES[id] ?? vault;
}

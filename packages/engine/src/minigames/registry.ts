import type { MiniGameModule } from './types';
import { vault } from './vault';

export const MINIGAMES: Record<string, MiniGameModule<any>> = {
  vault,
};

export const AVAILABLE_MODULES = Object.keys(MINIGAMES);

export function getModule(id: string): MiniGameModule<any> {
  return MINIGAMES[id] ?? vault;
}

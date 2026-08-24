/** Brain registry. One entry per enemy archetype. */

import type { EnemyId } from '../../game/types.ts';
import type { EnemyBrain } from '../Enemy.ts';
import { huskBrain } from './husk.ts';
import {
  spitterBrain, chargerBrain, turretBrain, skimmerBrain, splinterlingBrain,
} from './standard.ts';
import {
  brassGuardBrain, longEyeBrain, bomberBrain, cantorBrain,
  burrowSaintBrain, splinterBrain, chainWispBrain,
} from './advanced.ts';

export const BRAINS: Record<EnemyId, EnemyBrain> = {
  husk: huskBrain,
  spitter: spitterBrain,
  charger: chargerBrain,
  turret: turretBrain,
  skimmer: skimmerBrain,
  brass_guard: brassGuardBrain,
  long_eye: longEyeBrain,
  bomber: bomberBrain,
  cantor: cantorBrain,
  burrow_saint: burrowSaintBrain,
  splinter: splinterBrain,
  chain_wisp: chainWispBrain,
  splinterling: splinterlingBrain,
};

export function getBrain(id: EnemyId): EnemyBrain {
  return BRAINS[id] ?? huskBrain;
}

/** All authored room templates, indexed for the route generator. */

import type { DistrictId, RoomKind, RoomTemplate } from '../../game/types.ts';
import { CHAPEL_TEMPLATES } from './chapel.ts';
import { FOUNDRY_TEMPLATES } from './foundry.ts';
import { OSSUARY_TEMPLATES } from './ossuary.ts';
import { SPECIAL_TEMPLATES } from './special.ts';

export const ALL_TEMPLATES: readonly RoomTemplate[] = [
  ...CHAPEL_TEMPLATES,
  ...FOUNDRY_TEMPLATES,
  ...OSSUARY_TEMPLATES,
  ...SPECIAL_TEMPLATES,
];

const BY_ID = new Map<string, RoomTemplate>();
for (const t of ALL_TEMPLATES) BY_ID.set(t.id, t);

export function templateById(id: string): RoomTemplate | undefined {
  return BY_ID.get(id);
}

export function templatesFor(district: DistrictId, kind: RoomKind): RoomTemplate[] {
  return ALL_TEMPLATES.filter(
    (t) => t.kind === kind && (t.district === district || t.district === 'any'),
  );
}

export const HUB_TEMPLATE_ID = 'hub_lantern';

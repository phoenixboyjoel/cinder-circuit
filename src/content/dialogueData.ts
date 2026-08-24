/**
 * CINDER CIRCUIT — hub voice.
 *
 * Morrow is the masksmith. He remembers the runs the circuit does not, and he
 * says as little as the situation allows. Tallow is an automaton and does not
 * speak at all; its "barks" are stage directions for what the machine does.
 *
 * Nothing in here explains a mechanic. The tutorial strings do that, once.
 */

export type DialogueTrigger =
  | 'first_visit' | 'first_death' | 'death_boss' | 'death_hazard' | 'death_contact'
  | 'victory' | 'same_weapon_streak' | 'no_hit_streak' | 'first_purchase'
  | 'first_elite' | 'returning' | 'many_deaths' | 'near_miss' | 'district_progress'
  | 'meta_purchase' | 'all_bosses';

export interface DialogueLine {
  trigger: DialogueTrigger;
  text: string;
  /** Relative selection weight within a trigger. Defaults to 1. */
  weight?: number;
}

export const MORROW_LINES: readonly DialogueLine[] = [
  // --- arrival -----------------------------------------------------------
  {
    trigger: 'first_visit',
    text: "You will want a mask. The circuit does not look at faces, but I like to know which one came back.",
  },
  {
    trigger: 'first_visit',
    text: 'Take the bench if you need it. I do not charge for sitting.',
  },

  // --- deaths ------------------------------------------------------------
  {
    trigger: 'first_death',
    text: 'The first one is free. After this you pay for them in detail.',
  },
  {
    trigger: 'first_death',
    text: "You came back thinner than you went. That is the arrangement.",
  },
  {
    trigger: 'death_boss',
    text: 'It had your measure. Take less of the room with you next time.',
    weight: 2,
  },
  {
    trigger: 'death_boss',
    text: 'That thing has killed better and worse. You are somewhere in the middle.',
  },
  {
    trigger: 'death_hazard',
    text: 'The building killed you. It does that when you stop reading it.',
    weight: 2,
  },
  {
    trigger: 'death_hazard',
    text: 'Not even a fight. Just the floor doing the work it was laid for.',
  },
  {
    trigger: 'death_contact',
    text: 'It walked into you and you let it. Keep the distance you are given.',
    weight: 2,
  },
  {
    trigger: 'death_contact',
    text: 'Close work. You are not built for close work yet.',
  },
  {
    trigger: 'many_deaths',
    text: "I have stopped lettering the shelf. You go through masks faster than I can label them.",
  },
  {
    trigger: 'many_deaths',
    text: 'The circuit rebuilds itself and so do you. One of you is getting better at it.',
    weight: 2,
  },

  // --- good runs ---------------------------------------------------------
  {
    trigger: 'victory',
    text: 'You came up the stairs instead of out of them. Good.',
    weight: 2,
  },
  {
    trigger: 'victory',
    text: 'I will keep that mask on the high shelf. It has earned a shelf.',
  },
  {
    trigger: 'no_hit_streak',
    text: 'Clean. I notice, since I do the repairs.',
    weight: 2,
  },
  {
    trigger: 'no_hit_streak',
    text: 'Nothing to patch. Strange, sitting here with my hands empty.',
  },
  {
    trigger: 'near_miss',
    text: "A hand's width. I could see the scoring on the brass from here.",
    weight: 2,
  },
  {
    trigger: 'near_miss',
    text: 'You nearly stayed down there. Do not make a habit of nearly.',
  },
  {
    trigger: 'district_progress',
    text: 'Deeper than last time. The air changes down there; the mask will not.',
    weight: 2,
  },
  {
    trigger: 'district_progress',
    text: 'New ground. Hold it in your head, the circuit will not leave it where you found it.',
  },
  {
    trigger: 'all_bosses',
    text: 'Three of them down and the lamps still lit. I do not know what that means either.',
  },

  // --- habits ------------------------------------------------------------
  {
    trigger: 'same_weapon_streak',
    text: 'That gun again. I have started grinding the strap to match its recoil.',
    weight: 2,
  },
  {
    trigger: 'same_weapon_streak',
    text: 'You and that thing are getting hard to tell apart.',
  },
  {
    trigger: 'first_elite',
    text: 'The bright ones are wearing something extra. So should you.',
  },

  // --- economy -----------------------------------------------------------
  {
    trigger: 'first_purchase',
    text: 'Tallow does not haggle and does not remember. Easier on everyone.',
    weight: 2,
  },
  {
    trigger: 'first_purchase',
    text: 'Spend it down there. Crowns do not survive the trip home.',
  },
  {
    trigger: 'meta_purchase',
    text: 'Shards are ash that remembers being something. Good that you are spending them.',
    weight: 2,
  },
  {
    trigger: 'meta_purchase',
    text: 'That will hold. I built it to hold.',
  },

  // --- the long middle ---------------------------------------------------
  {
    trigger: 'returning',
    text: 'Back. Sit, and I will re-seat the strap.',
    weight: 3,
  },
  {
    trigger: 'returning',
    text: 'Same door, same hour. I had stopped counting, then started again.',
    weight: 2,
  },
  {
    trigger: 'returning',
    text: 'You look like the last time. That is neither a compliment nor an insult.',
  },
];

/** Picks a line for a trigger using the supplied 0..1 random value. Returns null when no line matches. */
export function pickLine(trigger: DialogueTrigger, rand: number, exclude?: string): string | null {
  const all = MORROW_LINES.filter((line) => line.trigger === trigger);
  if (all.length === 0) return null;

  // Avoid an immediate repeat, unless that would leave nothing to say.
  const fresh = exclude === undefined ? all : all.filter((line) => line.text !== exclude);
  const pool = fresh.length > 0 ? fresh : all;

  let total = 0;
  for (const line of pool) total += line.weight ?? 1;

  const r = Number.isFinite(rand) ? Math.min(Math.max(rand, 0), 0.9999999) : 0;
  const target = r * total;

  let acc = 0;
  for (const line of pool) {
    acc += line.weight ?? 1;
    if (target < acc) return line.text;
  }
  return pool[pool.length - 1].text;
}

/**
 * Tallow never speaks. These are descriptions of the machine, shown in the
 * same panel a line of dialogue would use.
 */
export const TALLOW_BARKS: readonly {
  trigger: 'greet' | 'purchase' | 'too_poor' | 'reroll' | 'leave';
  text: string;
}[] = [
  {
    trigger: 'greet',
    text: 'Tallow tilts its head, brass fingers already counting.',
  },
  {
    trigger: 'greet',
    text: 'The automaton unfolds from its bench and lays both hands flat on the counter.',
  },
  {
    trigger: 'purchase',
    text: 'Tallow sweeps the crowns into a slot in its chest, and something inside chimes once.',
  },
  {
    trigger: 'purchase',
    text: 'It wraps the goods in oilcloth with more care than the goods deserve.',
  },
  {
    trigger: 'too_poor',
    text: 'Tallow closes one hand over the item and does not move again.',
  },
  {
    trigger: 'too_poor',
    text: 'The counting stops. A single brass digit taps the empty side of the scale.',
  },
  {
    trigger: 'reroll',
    text: 'Tallow upends the tray, and the stock resettles into something else entirely.',
  },
  {
    trigger: 'leave',
    text: 'The automaton folds down, lamps dimming, still facing the door.',
  },
];

/** First combat room, in order: move, aim, fire, dash, reload, relic, alt-fire. */
export const TUTORIAL_STEPS: readonly { id: string; text: string; hint: string }[] = [
  { id: 'move', text: 'Move', hint: 'WASD' },
  { id: 'aim', text: 'Aim with the cursor', hint: 'Mouse' },
  { id: 'fire', text: 'Fire on the marked husk', hint: 'Left Click' },
  { id: 'dash', text: 'Dash through the gap', hint: 'Space' },
  { id: 'reload', text: 'Reload before the door', hint: 'R' },
  { id: 'relic', text: 'Trigger your relic', hint: 'Q' },
  { id: 'altfire', text: 'Spend Flux on the alt-fire', hint: 'Right Click' },
];

/** Keyed by district id and boss id. */
export const CODEX_INTROS: Readonly<Record<string, string>> = {
  chapel:
    'The Chapel is the front room of the circuit and its first apology. Every time you die it re-lays the tile, moves a door two spans left, and rings the hour as though nothing has happened. The kneelers are always still warm.',
  foundry:
    'Below the singing floors, the Foundry casts the parts that keep the Chapel standing. It does not know it is inside a cathedral and would not slow down if told. Whatever you break here is being poured again before you reach the stairs.',
  ossuary:
    'The Ossuary is where the circuit files what it could not rebuild. Racks of unmatched arms, sockets and half-faces, catalogued in a hand nobody living writes. Your old masks are shelved here too, in order, with dates.',
  bell_warden:
    'It was hung, not built, and it has kept the hour since before the machine learned to repair itself. The Warden strikes to reset the district, and anything standing inside the tone is counted as debris. Put it down and the hour restarts regardless; that was never the point.',
  furnace_saint:
    'The Foundry wanted something to bless the pour, so it made a saint out of the pour itself. It is fed by every death in the district, yours included, which makes you an ingredient as much as a problem. It burns hottest when it recognises a face it has already consumed.',
  hollow_sun:
    'Nothing about it is a sun except the way the Ossuary leans toward it. It is the last file the circuit keeps, the light held back in case the whole cathedral has to be started again from nothing. It has watched you come back more times than you have.',
};

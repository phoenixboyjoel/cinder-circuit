"""Wire the hub station sprites.

The four hub vendors and the training dummy had no art. Game built
`hubStations` from the room template's LIGHT ANCHORS and drew a floating text
label over whatever prop the template already put there — which is the
district's brazier, five times. Pixel-diffed at the real anchor positions, the
four "different" vendors were less different from each other than any of them
was from bare floor.

Morrow speaks 24 authored lines and was a brazier. Tallow's shop flavour line
describes brass fingers on a character that had never been drawn.

`src/art/sprites/npc.ts` now authors all five. This registers them in the atlas
and draws them, and stops the hub from stamping a light prop on top of a
station: the anchor still emits light, it just no longer emits a brazier.
"""
import io

ROOT = 'C:/PFS/projects/cinder-circuit/'


def edit(path, pairs):
    p = ROOT + path
    s = io.open(p, encoding='utf-8').read()
    for old, new in pairs:
        assert old in s, '%s: not found:\n%s' % (path, old[:280])
        s = s.replace(old, new, 1)
    io.open(p, 'w', encoding='utf-8').write(s)
    print('patched', path)


edit('src/render/Assets.ts', [
    ("  // --- weapons and icons -------------------------------------------------",
     """  steps.push({
    label: 'waking the lantern',
    run: () => {
      for (const kind of NPC_KINDS) {
        const set = buildNpcFrames(kind);
        set.frames.forEach(count);
        builder.addSet(npcSpriteKey(kind), set.frames, set.clips, set.directions);
      }
    },
  });

  // --- weapons and icons -------------------------------------------------"""),
])

# Import the module.
p = ROOT + 'src/render/Assets.ts'
s = io.open(p, encoding='utf-8').read()
import re
m = re.search(r"^import \{[^}]*\} from '\.\./art/sprites/environment\.ts';", s, re.M)
assert m, 'environment import not found'
s = s[:m.end()] + (
    "\nimport {\n  NPC_KINDS, buildNpcFrames, npcSpriteKey,\n} from '../art/sprites/npc.ts';"
) + s[m.end():]
io.open(p, 'w', encoding='utf-8').write(s)
print('npc import added to Assets.ts')

edit('src/game/Game.ts', [
    # Do not stamp a brazier where a station stands.
    ("""    const lightProp = district === 'chapel' ? 'brazier' : district === 'foundry' ? 'machine' : 'glyph';
    for (const a of room.lightAnchors) {
      props.push({ kind: lightProp, x: a.x, y: a.y, frames: 4, scale: 1, phase: rng.range(0, 6) });
    }""",
     """    const lightProp = district === 'chapel' ? 'brazier' : district === 'foundry' ? 'machine' : 'glyph';
    for (const a of room.lightAnchors) {
      // In the hub the first five anchors ARE the stations, and each one now
      // has its own sprite. Stamping the district's light prop on top of them
      // is what made all four vendors the same brazier. The anchor still emits
      // light — it just no longer emits a brazier as well.
      if (this.screen === 'hub' && this.hubStations.some((st) => st.x === a.x && st.y === a.y)) {
        continue;
      }
      props.push({ kind: lightProp, x: a.x, y: a.y, frames: 4, scale: 1, phase: rng.range(0, 6) });
    }"""),
])
print('done')

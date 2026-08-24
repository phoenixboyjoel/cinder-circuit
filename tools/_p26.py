"""The HUD shipped two-letter text placeholders over icons that already work.

`monogram()` in HUD.ts carries a comment explaining itself: "Sprite icons live
in the WebGL atlas and cannot be referenced from CSS, so the DOM carries the
atlas key on `data-icon` and draws a stamped monogram in the plate MEANWHILE."

That was true once. `src/render/IconSheet.ts` now cuts every UI-facing sprite
out of the atlas at boot, encodes it as a data URL, and installs a stylesheet
of `[data-icon="..."]` rules — including a base rule that gives anything with
the attribute nearest-neighbour, contained artwork. The weapon plate already
sets `data-icon`, so the real icon has been rendering underneath the letters
the whole time.

"Meanwhile" shipped: every boss frame reads CI, every hub frame reads CP and
WS. The monogram stays as the fallback for a slot whose atlas key is missing,
because a two-letter stamp is a better failure than an empty box — but it no
longer paints over artwork that exists.
"""
import io

ROOT = 'C:/PFS/projects/cinder-circuit/'


def edit(path, pairs):
    p = ROOT + path
    s = io.open(p, encoding='utf-8').read()
    for old, new in pairs:
        assert old in s, '%s: not found:\n%s' % (path, old[:260])
        s = s.replace(old, new, 1)
    io.open(p, 'w', encoding='utf-8').write(s)
    print('patched', path)


edit('src/ui/HUD.ts', [
    ("""/**
 * Two-character stamp derived from a display name. Sprite icons live in the
 * WebGL atlas and cannot be referenced from CSS, so the DOM carries the atlas
 * key on `data-icon` and draws a stamped monogram in the plate meanwhile.
 */
function monogram(name: string): string {""",
     """/**
 * Two-character stamp derived from a display name.
 *
 * This is now the FALLBACK, not the default. IconSheet cuts every UI sprite
 * out of the atlas at boot and installs `[data-icon="..."]` rules for them, so
 * a slot with a valid atlas key shows its real icon. A slot whose key is
 * missing still gets letters, because a two-letter stamp is a better failure
 * than an empty box — but for two years' worth of screenshots' equivalent, the
 * letters were being painted on top of artwork that was already there.
 */
function monogram(name: string): string {"""),
    # --- status chips -------------------------------------------------------
    ("""      chip.root.style('--fam', hex(familyTint(st.key)));
      chip.glyph.text(monogram(st.label));""",
     """      chip.root.style('--fam', hex(familyTint(st.key)));
      setGlyph(chip.glyph, `status_${st.key}`, st.label);"""),
    # --- relic --------------------------------------------------------------
    ("    b.relicGlyph.text(monogram(hud.relicName));",
     "    setGlyph(b.relicGlyph, `relic_${hud.relicId}`, hud.relicName);"),
    # --- carried weapon -----------------------------------------------------
    ("""      w.name.text(s.name);
      w.glyph.text(monogram(s.name));
      w.plate.attr('data-icon', s.icon);""",
     """      w.name.text(s.name);
      setGlyph(w.glyph, s.icon, s.name);
      w.plate.attr('data-icon', s.icon);"""),
    ("      w.offGlyph.text(monogram(o.name));",
     "      setGlyph(w.offGlyph, o.icon, o.name);"),
])

# The helper. Kept next to monogram so the pair reads as one decision.
p = ROOT + 'src/ui/HUD.ts'
s = io.open(p, encoding='utf-8').read()
ANCHOR = "function monogram(name: string): string {"
HELPER = """/**
 * Points a glyph cell at its atlas icon, falling back to a monogram.
 *
 * `installedIcons` is the set IconSheet actually emitted, so a key that never
 * made it into the atlas degrades to letters instead of rendering an empty
 * square. Both the attribute and the text are always written, so a slot that
 * changes from an icon-bearing item to one without cannot keep a stale icon.
 */
function setGlyph(cell: Cell, key: string, label: string): void {
  const has = key.length > 0 && hasIcon(key);
  cell.attr('data-icon', has ? key : '');
  cell.text(has ? '' : monogram(label));
}

function monogram(name: string): string {"""
assert ANCHOR in s
s = s.replace(ANCHOR, HELPER, 1)
io.open(p, 'w', encoding='utf-8').write(s)
print('setGlyph added')

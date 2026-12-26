# Geo Board — Geometry Whiteboard v6.7

## v6.7 — what is new (Rahul's XP-Pen buttons, 2026-12-26)

- **Number keys 1–8 select tools** (for the XP-Pen Deco mini7 V2
  express keys, set in the XP-Pen driver to send 1..8):
  **1 Pen · 2 Eraser · 3 Lasso · 4 Select · 5 Laser · 6 Ruler ·
  7 Protractor · 8 Compass**. Each key does exactly what tapping
  the dock does. Ruler/Protractor/Compass keys show the instrument
  ready on the board (placed in the working frame, synced) and
  never hide an instrument that is already showing — use the dock
  button to hide it. Keys work for the teacher only, plain digits
  only (no Ctrl/Cmd/Alt), and never while typing in a text box,
  chat, room code or password field. Existing letter shortcuts
  (V/P/L/E/S/F/I/T) are unchanged. Shortcut hints added to tool
  tooltips and the ? shortcuts list.


## v6.6 — what is new (Rahul's list, 2026-12-24/25)

- **Lasso deselect fixed**: after lasso-selecting writings,
  pictures or shapes, the group now shows a dashed box with a red
  ✕ button on its top-right corner — tap ✕ to deselect. Tapping
  empty board outside the group box also deselects (and starts a
  fresh lasso), tapping the Select tool or pressing Esc clears,
  and a new lasso replaces the old selection. Dragging inside the
  group box still moves everything together; Delete still removes
  the group. Switching from Lasso to Pen/Eraser also deselects.

## v6.5 — what is new (Rahul's list, 2026-12-23 night)

- **Unit cubes appear one by one**, like Rahul's "Count the cubes"
  reference video: 1 cube, then a row, then a layer, then layers
  stack — each layer a different colour, counter "N unit cubes",
  text "1 row / 1 layer / N layers = total". It is no longer a
  blue fill; **Water filling stays a separate demo** and is
  unchanged. Typed dimensions exact, partial cubes on fractional
  edges, Reroll removes cubes one by one in reverse.
- **Cone net proportions fixed**: the base circle looked too big
  beside the curved sector. Typed cm dimensions are now normalised
  to the 3D engine's extent before drawing, so perspective no
  longer blows up whichever part rotates toward the camera.
  Sector radius = slant, angle = 360r/slant (216° for r=3, slant=5),
  arc = 2πr, base radius = r — exact at 100% open and throughout.
- **Clone button removed** from every shape toolbar (2D and 3D).

## v6.4 — what is new (Rahul's video reference, 2026-12-23 night)

- **Clean volume fill for every solid**, matching Rahul's reference
  videos: clean panel, ONE big transparent shape in the centre,
  smooth blue fill rising layer by layer inside it, minimal text —
  title ("Count the cubes" / "Volume has units"), counter, dimensions,
  then formula + litre conversion revealed last (10 × 10 × 10 =
  1000 cm³ = 1 litre of water). Busy realistic demos (wooden blocks,
  steel tap, bubbles, graduations, rulers) replaced for cube, cuboid,
  triangular prism, cylinder, cone, sphere and hemisphere. Exact
  maths and typed dimensions kept; cone still pours exact
  ⅓ → ⅔ → full into a matching cylinder; sphere/hemisphere still
  exactly ⅔ of the matching cylinder. Reroll, no prediction pauses,
  students see the same progress live.
- **Lasso selects everything under its boundary** — writing strokes,
  lines, 2D shapes, text, images, frames, instruments and 3D shapes
  (partially circled items count). Dragging inside the group with the
  Lasso tool moves everything together; Delete removes the group;
  both sync to students.

## v6.3 — what is new (Rahul's list, 2026-12-23 evening)

- **Realistic volume demonstrations for every solid**, adapted from
  the vetted other-AI lab with its faults fixed: wooden unit blocks
  with partial cut blocks for fractional sizes (cube/cuboid),
  triangular slice stacking (triangular prism, equilateral as on the
  board), circular discs clipped inside the glass plus steel-tap
  water filling (cylinder), glass cone pouring exactly ⅓ → ⅔ → full
  into a matching cylinder, sphere/hemisphere lowering into its
  matching cylinder with displaced volume exactly ⅔ and a comparison
  bar. Ruler ticks, graduations, meniscus/ripples/bubbles, formula
  revealed last with terms highlighted, litres to 3 decimals
  (24 cm³ = 0.024 L), layer counter correct, labels clamped inside
  the demo box on small phones, each solid uses its own typed
  dimensions. Students see the same progress live.
- **Scaling ×8 and Same-volume demos removed** from the volume picker.
- **Perimeter Unroll at the base**: the bottom side stays anchored
  and the shape opens from the base into one straight line along the
  base line, smoother easing. Circle peels from its bottom point.
- **Reroll instead of Step**: ↩ Reroll rolls the straight line back
  into the shape (2D toolbar) and rolls volume demos back to the
  start (3D toolbar). No Step button anywhere.
- **2D fill colours in the shape toolbar**: colour swatches plus
  **No colour** (transparent), synced to students; saved boards keep
  their existing fill.

## v6.2 — what is new (Rahul's list, 2026-12-23 evening)

- **3D face labels never half-cut.** Labels (Top/Left/Front…) are drawn
  after all faces and shrink to fit the face, so rotating a solid or
  net no longer clips the writing.
- **Single-letter edge labels removed** (the small "a" on the cube and
  similar l/b/h); 2πr and angle labels stay.
- **Lines icon removed from the left dock** (and its N shortcut);
  lines already on saved boards still show. Dock is now 6 tools +
  Classes and fits without scrolling.
- **Perimeter Unroll opens the shape step by step.** Each side hinges
  open one by one from the shape itself, like unfolding a wire frame,
  until all sides lie in one straight line (colours, labels, total
  kept). Circle arc straightens the same way to 2πr.
- **No prediction pauses** in volume animations — they show everything
  straight through, no guess questions.
- **Volume demo picker** is shorter and dark with readable text.
- **Volume demo box can be closed**: red ✕ at its top-right removes
  it (students see it close too); clicking the box selects the solid
  so Delete/toolbar work.
- **Theme icon bigger with label**: 🌙 moon in dark mode, ☀️ sun in
  light mode, same size as the other right-strip icons.

## v6.1 — what is new (Rahul's list, 2026-12-23 evening)

- **Manual dimensions + drag, both (2D and 3D).** Select a shape and
  type exact centimetres in its toolbar — length/breadth, side,
  top/bottom/height/leg, base/height/side, diagonals, radius/diameter
  (2D); side, l/b/h, triangle side/length/height, radius/diameter/
  height/slant height (3D). The shape resizes to exactly those numbers;
  labels, perimeter/area (2D) and volume/surface area (3D) update and
  sync to students. Dragging handles / Size −/+ still work as before.
  Impossible values (e.g. leg shorter than height) are refused with a
  message. New 3D solids start at whole-number sizes (cube 5, cuboid
  6×3×4, cylinder r3 h7, cone r3 h4, sphere/hemisphere r3).
- **Volume animations (3D).** Pick a demo in the solid's toolbar, press
  ▶ Volume: unit-cube layers with counter (cube/cuboid), slice stacking
  base area × height (cylinder/triangular prism), cone pours into a
  same-r same-h cylinder ×3, sphere/hemisphere inside its matching
  cylinder (exactly ⅔), water filling (same water, wider base = lower
  level), same volume different shapes (24 cubes, three cuboids), and
  the scaling machine (side ×2 → volume ×8). Play/pause, Step, Speed
  ×0.5/×1/×2; a 🤔 prediction question pauses the animation once —
  press play again to reveal. Formula appears last. Students see the
  same progress live; no new sync message types.
- **Perimeter unroll (2D).** New ▶ Unroll button beside ▶ Perimeter:
  the boundary peels off side by side and straightens into one line
  below the shape, each piece keeping its side colour and length
  label, total length marked at the ends.

## v6.0 — what is new (Rahul's list, 2026-12-23 morning)

- **One Shapes icon with 2D / 3D options.** The dock now has a single
  **Shapes** icon; tapping it shows **2D** and **3D** choices. 3D is the
  same solids menu as before (cube, cuboid, triangular prism, cylinder,
  cone, sphere, hemisphere). **Lines** (line / arrow / measured) moved
  to their own separate dock icon, as Rahul asked. Dock still fits one
  page with no scrolling on mobile. Shortcuts: **S** = Shapes,
  **N** = Lines.
- **2D geometry shapes:** rectangle, square, trapezium, parallelogram,
  rhombus and circle as proper objects — drag to move, corner handles
  or Size −/+ to resize (square/circle keep equal sides), ⟳ handle
  rotates in a full circle, click again on overlapping shapes to select
  the one underneath, clone/delete as usual. Side lengths (cm) and
  angles are labelled; circle shows r and d. Default sizes use whole
  numbers for class (rectangle 8×5, square 5, trapezium 3/9 h4,
  parallelogram base 8 h4, rhombus diagonals 8/6, circle r3; 30px=1cm).
  Tap a shape button to add it, or drag on the board to draw it.
- **Perimeter animation** (▶ Perimeter under a selected 2D shape): a dot
  walks the boundary leaving a coloured trail, each side colours as it
  is covered, a live counter shows distance covered and the formula
  builds below (e.g. Perimeter = 2(l + b) = 2(8 + 5) = 26 cm). Circle
  circumference unrolls into a straight 2πr line. Pause mid-way, step,
  and speed ×0.5/×1/×2 controls included.
- **Area animation** (▶ Area): rectangle/square fill with unit squares
  row by row with a counter; parallelogram triangle cuts and slides
  into a rectangle (base × height); trapezium duplicate rotates 180°
  to form a parallelogram — one trapezium is ½(a + b)h; rhombus
  diagonal triangles rearrange into a d₁ × d₂/2 rectangle; circle
  sectors rearrange into an ≈ πr × r rectangle. Formula with numbers
  shows below. Students watch the same animation live (progress syncs
  through the existing shape sync; `sync.js` byte-identical).
- Old saved boards keep working: previous stamp shapes render as
  before, and new 2D shapes carry a fallback stamp type so older
  clients still draw an approximation.

## v5.9 — what is new (Rahul's list, 2026-12-22 evening)

- **Rotate 3D shapes in any direction.** The ⟳ rotate handle now turns
  a shape on both axes: drag sideways to spin (Y axis), up/down to tilt
  (X axis), diagonal for both together — full 360° either way, mouse or
  touch. (Before, the handle changed only one axis; two-axis spin was
  Shift-drag only.) Students see the same orientation live.
- **Lines only (no colour) toggle.** A clear labelled **Lines only**
  button in the selected-shape toolbar: no face colour, all edges
  visible, hidden edges dashed, no labels — the pure skeleton, closed,
  half-open or net. Tap again and colours return exactly as they were.
- **Classes moved into the left dock.** The class tray no longer sits
  at top-middle eating student phone screen. One **Classes** icon below
  Text Box in the left dock shows the current class name; tap it for
  the class list (switch / add / rename / close as before). Students
  see just that one icon. All dock icons fit on one page with no
  scrolling, including short landscape phones.

## v5.8 — what is new (Rahul's device-test list, 2026-12-22)
1. **Triangular prism replaces rectangular/square prism** in the 3D menu — 2 triangular faces + 3 rectangular faces, opens/closes to its net with labels and dimensions, spins like the other solids. Saved boards with the old prisms still render them.
2. **3D shapes drag, resize and select properly** — click a placed solid (also in the 3D tab) to select it, drag its body and it follows the pointer; Shift-drag or the rotate handle spins it. Size −/+ buttons in the floating toolbar plus corner handles resize it; students see size/position live. New shapes deploy slightly offset instead of stacking exactly, and a repeated click (or Alt-click) on overlapping shapes cycles to the one underneath so it can be moved or deleted.
3. **Open/close no longer shakes past 50%** — the projected centre used to wander and reverse direction mid-open; the drawing is now anchored so the centre stays put through the whole animation.
4. **Students can use the voice call fully** — no teacher password needed and the mic is no longer locked off for students (Mic button mutes/unmutes for everyone).
5. Nothing else changes: tools, instruments, lasso, frames, class tabs, sync, cloud save and teacher password work as before; `sync.js` is byte-identical.

## v5.7 — what is new (new 3D solids engine, 2026-12-22)
1. **All 8 solids now open and close with a true fold/unfold animation** — cube, cuboid, rectangular prism, square prism, cylinder, cone, sphere and hemisphere. Drag the Open slider under a selected shape; drag the shape itself to spin/tilt it closed, half-open or fully open. Students see the same state live.
2. **Cube: all 11 nets.** Cuboid and prisms: 11 net patterns to choose from (the picker says so honestly — a cuboid with all sides different has 54 nets in total). Cylinder unrolls to the exact 2πr rectangle with both circles; cone opens to its exact sector; sphere/hemisphere peel open into gores (they could not open before).
3. **Face labels and dimension labels** (Front/Top/Base, l/b/h, r, 2πr, sector angle) appear as the net opens. Your own face colours and the wireframe (✕) button still work; hidden dashed edges and A–H vertex labels still show on a selected closed box.
4. **Rectangular and square prisms look different now** — rectangular prism is a flat slab, square prism has obvious square ends, cuboid stands taller. Shapes auto-fit: closed shapes are a good size and open nets never clip.
5. **Only 3D shapes changed.** Tools, instruments, lasso, frames, class tabs, sync, cloud save and teacher password work exactly as before; `sync.js` is byte-identical. Saved boards keep working (old nets 8–11, which never folded correctly, now show the correct nets).

## v5.6 — what is new (Rahul's list, 2026-12-20)
1. **Compass rotation knob stays close** — the green swing knob now sits a fixed short distance just beyond the pencil tip, at any radius, instead of floating far below the compass. Dragging it sweeps the arc exactly as before.
2. **Lasso selects instruments and 3D shapes only** — loop around the compass, ruler, protractor or a 3D shape to select them together; writing and drawing inside the loop are never selected. Drag a selected instrument/3D shape to move the group, Delete removes the group (instruments hide, as single delete does), 3D shapes in the group still clone. The Select marquee is unchanged and still selects everything.
3. Nothing else changes: tools, shortcuts, sync, class tabs, cloud save and teacher password work as before; `sync.js` is byte-identical.

## v5.5 — what is new (Rahul's list, 2026-12-20)
1. **Ruler and protractor are much more transparent** — only the white/clear body is see-through, so the drawing underneath shows clearly. Digits, ticks, markings, metal trims and knobs stay fully opaque and sharp (markings turn light on the dark board so they stay readable over the transparent body).
2. **The compass marks its centre** — drawing an arc or circle now leaves a small centre dot in the arc's colour. One Undo removes arc and dot together; the dot erases/rubs like a normal stroke and students see it too.
3. **Compass pencil colour follows the pen colour** — pick a colour in the Pen tab and the compass pencil (band + tip) shows that colour, in its true writing colour (white pencil for ink on the dark board). No more always-red pencil.
4. **Honest pen swatches** — the first colour is now **White** on the dark board (it writes white, as before) and **Ink Black** on the light board (writes black). No swatch lies about its colour; saved boards are unchanged.
5. Nothing else changes: tools, shortcuts, sync, class tabs, cloud save and teacher password work as before; `sync.js` is byte-identical.

## v5.4 — what is new (realistic instruments, 2026-12-20)
1. **Compass, ruler and protractor redrawn in a realistic premium metal style** (Rahul chose "Style 1: Realistic" from three style pictures): brushed-silver compass legs with rose-gold collars, knurled hinge crown and grip stem, steel needle and graphite pencil point; clear-acrylic ruler and protractor with brushed-metal band, rose-gold edge trim and engraved markings.
2. **Rendering only** — instrument behaviour is unchanged: hinge-ball rotate, leg move, pencil-tip resize, ruler snap-to-edge drawing, protractor flip and stamp ray, all markings (0–30 cm, 0–180°) exact and legible, students see the same instruments. Static ruler/protractor faces are cached offscreen so dragging stays smooth.
3. Nothing else changes: tools, shortcuts, sync, class tabs, cloud save and teacher password work as before; `sync.js` is byte-identical.

## v5.3 — what is new (Rahul's list, 2026-12-20, layout/UI + scroll fix)
1. **The left tool strip is shorter** — all 7 tabs (Select to Text Box) fit on screen with no scrolling on a normal laptop window.
2. **Class tabs sit at the top centre** (Class 6, Class 8, + New tab) in their own pill. Adding more classes keeps the row centred; it scrolls inside itself instead of overlapping the side trays.
3. **Sub-options open as a vertical column** beside the left strip (Pen, Highlighter, Laser, colours, sliders stacked), instead of a wide bar across the top.
4. **Clicking anywhere else closes the sub-options** — tap the board or any other button and the tray disappears; clicking an option inside keeps it open.
5. **Two-finger scroll fixed:** plain two-finger scroll / mouse wheel now always pans the board and never zooms. Pinch (Ctrl+wheel) zooms, as before. (Before, a fast or steady two-finger scroll could be misread as a zoom burst.)
6. Nothing else changes: tools, shortcuts, instruments, sync, class tabs, cloud save and teacher password work as before; `sync.js` is byte-identical.

## v5.2 — what is new (Rahul's list, 2026-12-20, layout/UI only)
1. **Renamed: Argon is now Geo Board** — brand name and page title. The web address (rd01057.github.io/argon-whiteboard), room codes, sync, cloud save and teacher password are unchanged; students' links keep working.
2. **The tool dock is now a vertical strip on the left edge**, mirroring the right strip: Select, Pen, Shapes & Lines, Frames & Grids, Instruments, 3D Solids, Text Box stacked with the same pastel colours and labels. Tapping a tab opens that tab's tools in the floating sub-toolbar beside the strip (to its right); tapping the same tab, ▾, or the canvas closes it, as in v5.1.
3. **The room card opens just below the Geo Board brand card** (top-left) instead of at the extreme right. Tap the brand name/logo to show/hide it, as in v5.1; the Live pill stays top-right.
4. Nothing else changes: tools, shortcuts, instruments, sync, class tabs, cloud save and teacher password work as before; `sync.js` is byte-identical.


## v5.1 — what is new (Rahul's UI fixes on v5.0, layout/UI only)
1. **The bottom-right card is now a thin vertical strip on the right edge** — Pan, Focus, Curtain, Delete, Clear, New, Undo, Redo, Keys and Theme, icons with small labels. The angle/radius/length readouts, the F1/11 frame navigation and the zoom percentage +/− are removed from the UI (zoom still works with wheel/pinch, frame jump still works with the [ and ] keys).
2. **The middle-bottom tool tray no longer sits there permanently.** It is hidden when the board opens; tapping a bottom-dock tab opens that tab's tools (Pen colours/slider, Shapes, Frames, Instruments, 3D, Text — all unchanged), and tapping the same tab again, the ▾ button, or the canvas to start drawing closes it. The Select help text is gone; Clone/Crop remain.
3. **The room card (code, Copy Link, Save, cloud status, lock) is hidden by default** and appears only when you tap the "Argon" name/logo at the top-left; tap again to hide. The Live pill and device count stay visible, and the top-right Live pill no longer overlaps the image/PDF/chat/voice icons.
4. The bottom-left dock is exactly as in v5.0. Nothing else changes: tools, shortcuts, instruments, sync, class tabs, cloud save and teacher password work as before; `sync.js` is byte-identical. Students no longer see the right strip at all.

## v5.0 — what is new ("Premium Dock" redesign, built on v4.30, layout + styling only)
1. **The top bar and left icon rail are gone — the canvas is now ~95% of the screen.** Every control floats in soft glass cards over the board, matching the design image Rahul chose on 2026-12-20: top-left card (Argon + TEACHER badge + class tabs with "+ New tab"), top-right card (Live status + device count, room code, Copy Link, Save, cloud status, teacher lock) with image/PDF/chat/voice icons beside it, a bottom dock with the 7 tool tabs as big pastel-coloured labelled buttons (Select, Pen, Shapes & Lines, Frames & Grids, Instruments, 3D Solids, Text Box), the active tab's tools in a floating sub-toolbar card next to the dock (collapsible with the ▾ button for full canvas), and a bottom-right card with the angle/radius/length readouts, Pan/Focus/Curtain/Delete/Clear/New, Undo/Redo, shortcuts/theme, frame navigation and zoom.
2. **Dotted board surface is the default** for new frames (Grid/Dots/Lined/Blank still selectable in Frames & Grids; saved boards keep their own surface).
3. **Room setup (Supabase URL/key, Create/Join) now lives in a floating drawer** opened by tapping the Live/Room Sync pill in the top-right card; it starts closed so the board opens clean. Copy Link and Save stay visible in the card.
4. Nothing else changes: every tool, shortcut (V/P/S/F/I/T, Ctrl+Z...), instrument, sync message, class-tab rule, cloud save and teacher password works exactly as in v4.30. `sync.js` is byte-identical. Students see the same floating cards minus teacher-only controls, and the dock shrinks/scrolls on narrow portrait phones.

## v4.30 — what is new (one item, built on v4.29)
1. **The Rubber now erases straight lines and compass circles too** — before v4.30 it only rubbed freehand and highlighter strokes, so a ruler line or a compass circle would not rub at all. Now rubbing across a straight line cuts it: the middle splits it in two, an end shortens it, the whole line disappears when rubbed away — each surviving piece stays a straight line in the same colour and thickness. An arrow keeps its arrowhead only on the piece that still holds its tip, and a protractor ray keeps its angle label only on the piece still starting at the centre. Rubbing part of a compass circle cuts an arc out of it, centre dot, radius line and "r = x cm" label included. One Undo still restores the whole rub, and students see the same splits. Shapes, text, images and measure segments are still the whole-stroke Eraser's job.
2. Nothing else changes: the v4.29 batch (compass colour kept local, frameless new tabs, no-gap frames, zoom out to 10%, wheel scrolls while dragging), the v4.28 two-window fix (empty snapshots dropped, tab lists merge, no cross-window follow), the v4.27 tab-switch fix, the compass split, the shared eraser/rubber slider, lasso, pen-tab reset, class-tabs sync, fonts, laser, paste and everything else work exactly as in v4.29.

## v4.29 — what is new (five items from Rahul's 2026-12-09 batch, built on v4.28)
1. **The compass pencil point no longer changes colour on its own** — the colour now belongs to each window: picking a pen colour still sets your own pencil colour, but a compass move, a snapshot or a saved board from the other window can no longer overwrite it. With two windows open, each keeps the colour of its own pen.
2. **A new class tab opens with no frame at all** — before v4.29 every new tab arrived with one empty "Frame 1" already on it. Now a new tab is completely empty and you add frames yourself from the Frames panel. Drawing freehand, pasting, and adding the first frame all work on a frameless tab, and the PDF button simply asks you to add a frame first.
3. **Frames added in a batch now touch edge to edge** — the number box used to stack them with a 40 px gap between each pair. Now the gap is 0: five frames land as one joined column with no gap between any two boards. Adding a single frame is unchanged.
4. **Zoom out now reaches 10%** — the limit was 20%. Everything that zooms (wheel, fit-to-screen, follow-zoom) reads the same limit, so 10% works everywhere.
5. **The mouse wheel scrolls the view while you are dragging** — before v4.29 the wheel always zoomed, so dragging a selection down toward the frames below did nothing useful. Now, while the left button is held on a drag (selecting, moving, drawing, erasing), the wheel scrolls the view instead, and the things you are dragging stay glued to the cursor. Let go and the wheel zooms again, exactly as before. A trackpad pinch still zooms even mid-drag.
6. Nothing else changes: the v4.28 two-window fix (empty snapshots dropped, tab lists merge, no cross-window follow), the v4.27 tab-switch fix, the compass split, the shared eraser/rubber slider, lasso, pen-tab reset, class-tabs sync, fonts, laser, paste and everything else work exactly as in v4.28. The rubber erasing lines/circles (wishlist item 13) is NOT in this version — Rahul said not to build it yet.
1. **An empty board arriving from another window can no longer wipe the board you are looking at** — before v4.28, any board snapshot whose tab matched yours was applied with no questions asked, so if the other window answered a sync request while its own board was momentarily blank (just switched tabs, still loading), your full Class 6 board was replaced by a blank one, and the next save could delete its saved copy for good. Now an empty snapshot over a board with writing on it is dropped. A deliberate clear still works: the "New board" button flags its empty snapshot, and only a flagged one is allowed to clear another window.
2. **Tab lists now merge instead of replacing** — before v4.28, adopting a tab list from the room replaced your whole list, so a fresh second window that still only knew Class 1 could make the Class 6 tab vanish from every other window's bar (its saved board survived, unreachable). Now incoming lists are merged in: your tabs are never dropped by adoption. Closing a tab deliberately still reaches every window, through its own `tab_closed` message.
3. **A half-loaded window never answers a sync request, and teacher windows no longer yank each other between tabs** — a window whose board has not finished loading stays silent instead of sending a blank board, and a teacher window with work on its board stays on its own tab when another teacher switches (students still follow the teacher as before; a teacher with a blank board still follows, for a fresh join).
4. Nothing else changes: the v4.27 tab-switch fix (blank first, then load the tab's own saved board), the compass split, the shared eraser/rubber slider, frames by number, lasso, pen-tab reset, class-tabs sync to students, fonts, laser, paste and everything else work exactly as in v4.27.

## v4.27 — what is new (class tabs load their own saved board after a reload, built on v4.26)
1. **Switching class tabs after reopening the board no longer copies the current tab** — each tab now loads its own saved board. Before v4.27, tab boards lived only in the page's memory, so after any reload every tab's saved board was forgotten; tapping another tab then just copied whatever was on screen into it, and the safety check that should have loaded that tab's own saved copy refused because the screen was already full. Now the switch applies a blank board first and then loads that tab's own saved board from the cloud (its own row per room+tab), falling back to this device's backup when the cloud has nothing. Class 1's work stays on Class 1, Class 6 gets Class 6's own board (or a blank board if it never had one).
2. **A pending save from the old tab can no longer leak into the new tab** — switching tabs now cancels any save still waiting from the tab you just left, so the old tab's board can never be written under the new tab's name.
3. Nothing else changes: the compass split (ball rotates, pencil resizes, legs move), the shared eraser/rubber slider, frames by number, lasso, pen-tab reset, class-tabs sync to students, fonts, laser, paste and everything else work exactly as in v4.26.

## v4.26 — what is new (compass handles split: ball rotates, pencil resizes, legs move, built on v4.25)
1. **The hinge ball now rotates the compass** — dragging the small dark ball (✥) above the compass turns the whole compass around the needle, and the size stays exactly the same, because rotating can no longer change the radius. Before v4.26 the same pencil drag did both jobs: it rotated while your hand stayed close to the circle, but a drift of more than 12 px latched a resize, so a long rotation sweep changed the size mid-turn. Now each handle does one job only.
2. **The pencil tip now only resizes** — dragging the pencil tip changes the opening (0.8–16 cm as before) and the angle stays exactly where it was. Rotation has moved to the ball, so the pencil drag cannot rotate at all.
3. **The legs still move the compass** — dragging either leg picks the whole compass up and puts it somewhere else, exactly as before. The needle still moves the pivot, the green ↻ handle still sweeps arcs and circles (its start angle is now set by rotating with the ball), and the radius badge still reads live.

## v4.25 — what is new (shared eraser/rubber slider, add N frames vertically, lasso tool, pen tab resets to pen, built on v4.24)
1. **One shared size slider for Eraser + Rubber** — the two separate sliders are gone. A single slider sits in the Pen tab; its label and range follow the tool you pick — "Eraser:" 2–20 when the whole-stroke eraser is selected, "Rubber:" 4–40 when the rubber is selected — and each tool remembers its own size when you switch back. While the pen, highlighter, laser or measure is active, the slider shows the last-used eraser tool's size and still edits it. The cursor dot still follows the active eraser's size; erasing and rubbing themselves work exactly as in v4.24.
2. **Add several frames at once** — the Frames section has an "Add multiple" box: type a number (1–20) and press + Add, and that many frames appear in a vertical column, one below the other with a 40 px gap. The first frame is centred on the current view, exactly like the single Add buttons; the rest stack below it. Frames are titled in sequence (Frame 5, Frame 6, …) and use the size of the last frame added (16:9 desktop until one is added). One Undo removes the whole batch, and every frame syncs to students the usual way.
3. **Lasso tool (in the Pen tab)** — draw a freehand loop around things and everything whose centre falls inside the loop is selected together, so you can move, delete or copy them as a group. It works like the rectangle marquee, but the loop follows your hand — handy when the things you want are scattered or mixed in with things you don't want. Instruments are never selectable, a plain click clears the selection, and students stay view-only (they pan instead).
4. **The Pen tab always opens on the Pen** — switching to the Pen tab now selects the Pen tool itself instead of remembering the eraser, rubber, highlighter or laser you used last. The keyboard shortcuts still do what they say: E lands on the eraser, L on the laser, P on the pen.

## v4.24 — what is new (two erasers with sliders, Draw Circle removed, compass arc start-angle, ruler-ghost fix, built on v4.23)
1. **Two erasers, each with its own size slider** — the Pen tab now has an Eraser (whole-stroke, as before: tap or drag deletes the whole stroke/shape/text/line) and a new Rubber (a real rubber: it erases only the part of a stroke you rub, the rest of the stroke stays, split into the surviving pieces). Both have a size slider next to the pen Size slider; the eraser keeps its default 8 px dot and 10 px hit radius, the rubber's dot shows its footprint.
2. **Draw Circle is gone** — the compass no longer has the "◯ Draw Circle" button (canvas or toolbar). A full circle still comes from swinging the compass 360° with the ↻ handle. Everything else on the compass is unchanged: hinge, needle, pencil, radius badge, draw-dot.
3. **Compass arc starts where you put the pencil** — rotating the pencil no longer wobbles the radius (mostly-tangential movement rotates only; a clear inward/outward move changes the radius), and the ↻ handle's hit area is bigger, so the sweep is easy to start. The arc starts exactly at the pencil's angle and stops where you release — a 70° sweep is a 70° arc.
4. **Ruler ghost fixed** — deleting an instrument (e.g. select the ruler, Backspace) now repaints the board synchronously as well as asking for a frame, so a missed repaint can no longer leave the ruler's shadow behind until the next click.

## v4.23 — what is new (class tabs sync to students + sharp compass tips, built on v4.22)
1. **Class tabs sync** — the tab list (names + which tab is active) is now sent to every device in the room. When the teacher creates a new class tab, renames one, closes one, or switches tabs, the students' phones follow to the same tab. Before v4.23 the tab list lived only in the teacher's browser (localStorage) and tab switches were per-device by design, so a new class never appeared on student phones at all.
2. **No cross-tab leaks** — every live board message (strokes, shapes, text, images, instruments, laser, spotlight, clears) is tagged with its tab, and a device drops content for a tab it is not on. Before v4.23 a stroke drawn on Class 2 could land on the students' Class 1 board, because nothing carried a tab. Chat, voice and presence are room-level and still reach everyone on any tab.
3. **Late joiners land on the right tab** — a board snapshot now carries the tab list + active tab. A student joining with an empty board switches to the tab being taught and takes its board; a student mid-class on another tab with work on it keeps their tab (only the list is adopted — they can tap over). The teacher's cloud save also names its tab, so a save on another tab pulls the student over instead of into the wrong tab.
4. **Sharp compass tips** — both legs now taper to a needle point whose apex is exactly the pivot / radius point: a steel spike on the needle leg, a sharpened pencil (coloured spike + dark graphite point) on the pencil leg. Before v4.23 both legs ended in big round blobs (+ / ✎) that hid the exact point inside a circle, so precise placement was guesswork. Dragging the tips works exactly as before (the hit test is distance-based, not picture-based); the hinge, swing handle and Draw Circle button are unchanged. Students cannot rename or close tabs (like the + New tab button since v4.8) — their list comes from the teacher.

## v4.22 — what is new (font picker + bold / italic / underline, built on v4.21)
1. **Font picker** — the Text Box tab now has a Font dropdown, and the floating bar under a selected text box has one too: Inter (Default), Serif, Handwriting, Mono, Bengali (Hind Siliguri). The picked font applies to the selected box and becomes the default for the next box; pasted text uses it as well. It syncs to students and saves to the cloud. Old text boxes keep looking exactly as before (Inter, weight 600).
2. **Bold, italic, underline** — B, I and U buttons sit next to the font dropdown in both places. Bold is weight 700 (today's text is 600, so it is a visible step up); underline is drawn by hand under each line, since canvas has no built-in underline. All three sync to students, show in the editor while typing, and carry into the frames-only PDF export.
3. One honest limit: the picker changes Latin fonts; Bengali text written in a Latin font still falls back to the device's Bengali font — pick the Bengali font for Bengali text boxes.

## v4.21 — what is new (pasted text + pasted images land on the frame, built on v4.20)
1. **Pasted text now lands on the board** — copying text from anywhere (a book, a website, a document) and pressing Ctrl/Cmd+V used to do nothing, because paste only looked for images. Pasted text now becomes a text box on the board, in the current text size and colour, synced to students and saved to the cloud like any typed text. The font is still Inter — the board has one font and no font picker, so a pasted font cannot carry over; only the words land.
2. **Pasted things land on the exact frame** — pasted text and pasted/picked images now drop at the centre of the working frame (the frame under the centre of the current view), the same rule shapes and lines have followed since v4.13. With no frame under the view centre they still land at the view centre. Dragged-and-dropped images are unchanged (they land where they are dropped).
3. Long pasted lines are wrapped at ~70 characters (the board draws one line per line-break and never wraps by itself), and pastes are capped at 2000 characters so one paste cannot flood the room sync.

## v4.20 — what is new (1 small change, built on v4.19)
1. **Laser pointer trails last longer** — the red laser trail used to fade out after 1.1 seconds, too quick to read while pointing at something in class. It now lasts ~2 seconds. One named constant (`LASER_TRAIL_MS = 2000`) drives both the point lifetime and the visual fade, so they can never drift apart again. Everything else is v4.19 unchanged.

## v4.19 — what is new (4 fixes from device testing, built on v4.18)
1. **No more popups while writing** — saving to the cloud and (re)joining the room used to flash a popup every few seconds ("Cloud saved", "Joined live room"). Routine saves and joins are now silent: the status line already shows "Cloud: saved 21:40" and the badge already says "Live Sync". Popups are kept only for things that need you: a failed save, a failed sync, or the connection giving up ("reload the page").
2. **A line drawn along the ruler edge now stays** — pressing the pen on the ruler's top edge showed the line while dragging, but it vanished on release, because the release code checked "anything to do with the ruler" before the code that saves the line — and a ruler line IS "to do with the ruler", so it was swallowed. The save now runs first. Moving, resizing and rotating the ruler itself are unchanged.
3. **A chat picture that gets stuck now says so** — a picture sent in the board's chat travels in small pieces; if the connection dropped mid-send, one piece was lost and the other side waited forever on "Receiving picture…". Now a picture that isn't complete after 10 seconds is marked "Picture unavailable" — send it again and it goes through. The same timeout now also stops a stalled board photo or snapshot from waiting forever (those already showed an "arrived incomplete" message when the transfer failed).
4. **Voice calls rejoin properly after leaving** — joining sent one "I'm joining" message and never repeated it, so a single lost message left you in a call alone; and if your "I left" message was lost, the other side kept your dead connection and offered on it. Now a join is repeated at 2 s and 5 s until someone answers, every join starts a fresh connection (no dead ones reused), and if a call dies unexpectedly the board re-announces once so the other side offers again.

## v4.18 — what is new (rejoin-loop fix, built on v4.17)
1. **A flapping connection no longer replays the whole join** — on 2026-11-11 the board looped "Joined live room → Restored saved board → connected → again", even though v4.17's one-client fix was holding (no "Multiple GoTrueClient" warnings anywhere). The socket itself was dying at the network level (Safari showed "The network connection was lost"), and each drop made the board rejoin AND re-restore the cloud board, because the code ran the restore on every rejoin instead of only the first join. Now the cloud board is restored on the first/manual join only — a rejoin catches up from the snapshot it already requests, so a single drop recovers quietly with no "Restored saved board" flash.
2. **Rejoins are now capped in total, not just in a row** — v4.17 gave up after 8 *consecutive* failed retries, but a successful rejoin reset the counter to zero, so a socket that dropped every minute and rejoined fine each time could loop forever without ever giving up. Now the board also counts total auto-rejoins in a rolling 5-minute window and stops after 5, showing "Connection lost — reload the page to reconnect". A manual join (or returning to the tab) resets the count.

## v4.17 — what is new (sync flap-loop fix + room teacher password + v4.15 cone/cylinder + pen default 2, built on v4.16)
1. **The reconnect loop is fixed at its root** — v4.16 created a brand-new Supabase client on every rejoin and never disconnected the old one (the console proved it: 100+ "Multiple GoTrueClient instances" warnings in one page session). The abandoned clients kept firing late "closed" signals that tore down each fresh connection — disconnected → reconnecting → reconnected, forever, until a force reload. Now there is ONE client for the life of the page (a rejoin swaps only the channel), every subscribe callback carries a generation number so a stale signal is ignored, retries back off (3s, 6s, 12s, 24s, then 30s) and give up after 8 tries with a "reload the page" message instead of retrying forever. The board also rejoins the moment you return to the tab (or come back online) instead of waiting for the next 10 s check, and the watchdog now checks the socket itself — a channel can say "joined" while its socket is dead, which the old check could never see (that is why it also happened when the teacher was alone on the board).
2. **One teacher password per room** — the old PIN lived on each device separately, so on a student phone with no PIN set, whatever the student typed twice BECAME the teacher PIN. Now the teacher sets ONE password for the room (6–20 characters, letters and numbers); it is stored in the cloud as a salted PBKDF2 hash (100,000 rounds — new table `room_pins`, see `supabase-room-pins.sql`, one-time setup in Supabase), and every device must match it. Wrong passwords lock the room for 1 min, then 5, then 15 (the lock survives a reload). The teacher can change the password from the board (it asks for the current one first). After this update every device asks for the room password once — students' old unlocks stop working. Honest limit: this is still a lock inside the browser, not accounts — it stops the random-password trick completely, but not a student who opens developer tools and flips a switch by hand.
3. **Cone & cylinder opening, from v4.15** — the open cylinder is now a proper rectangle with two circles (its top and bottom edges are drawn, and the side edges stop at the rectangle instead of running into the circles' centres); the cone's mid-open fan is gone (only the two peel lines from the apex remain). The finished flat nets are unchanged.
4. **Pen starts at 2 px, not 4 px** — a fresh-open board now has the thickness slider on 2. The slider still runs 1–20.

## v4.16 — what is new (live-sync freeze fix, built on v4.14 — v4.15's cone/cylinder fix is NOT in this build)
1. **The board now notices a dead connection and reconnects** — a watchdog checks every 10 s: if the channel is not joined, or nothing has arrived for 45 s while other devices are in the room, the pill turns to "Connection lost — reconnecting…" and the board re-joins the room. A channel closed by the server ('CLOSED', previously ignored — the green dot stayed on) now triggers the same recovery. A solo board never "reconnects" itself (silence is normal with nobody else in the room).
2. **The catch-up snapshot is sent in small pieces** — the whole-board snapshot (which grows past Supabase's 256 KB broadcast cap after ~250 strokes, about 15–20 min of class) now travels chunked in ~32 KB pieces using the same machinery as photos. Small boards still go direct. Only the room creator or the teacher answers snapshot requests, so six devices don't burst ~80 messages at once.
3. **"Save now" now reaches the students' phones** — saving to the cloud also sends a tiny "cloud updated" message, and student devices pull the saved board from the cloud at once. Teachers ignore it (they are the source).
4. **The device count means live devices** — peers not heard from in 90 s are dropped from the count (it used to only ever grow), and every device announces itself every 30 s so the count stays honest.

## v4.14 — what is new (2 fixes from device testing, built on v4.13)
1. **Coloured 3D faces keep their colour from the inside** — box shapes (cube, cuboid, both prisms) used to skip back-facing faces entirely, so a coloured face went blank as soon as it rotated to the far side. Back faces are now filled with the same colour (not stroked — their edges stay dashed, as before). Same fix in the PDF export.
2. **Cone & cylinder opening matches the reference video** (mathmarvels "Net of a Cone and Cylinder") — a real peel instead of a cross-fade / widening rectangle: a slit opens at the front centre and the surface peels apart symmetrically; the cone's apex stays fixed and its base circle stays tangent to the sector arc at every step; the cylinder's bottom circle detaches first and is a full face-on circle by ~40% open. The finished flat nets are unchanged (they already matched the video). The PDF now draws the open cone/cylinder the same way instead of only the closed outline.

## v4.13 — what is new (3 fixes from device testing, built on v4.12)
1. **Shapes land inside the working frame** — 3D shapes, 2D shapes and lines now drop at the centre of the frame being worked on (same rule as the v4.11 instruments), instead of the centre of the screen. With no frame under the view centre they still land at the view centre.
2. **Hover-aware mouse wheel** — hovering the left toolbar scrolls the toolbar; hovering the tool-options strip scrolls it sideways; hovering the board zooms as before.
3. **Text box font size edits the written text** — a floating A− / size / A+ bar under a selected text box resizes that box live (synced, undoable); the panel Size box does the same when a text is selected, and still sets the size for the next box when nothing is selected. Double-click a text box (any tool) to edit its words again.

## v4.12 — what is new (code review fixes, 60fps smoothness, UI polish & 6 live-teaching additions, built on v4.11)
1. **Sync & Broadcast reliability fixes (`sync.js` + `interactive.js`)**:
   - **Per-event broadcast throttling (`sync.js`)**: Replaced the single shared `lastInstrumentBroadcast` timestamp with a per-event-and-ID map (`lastBroadcastByType`) so simultaneous broadcasts (such as `compass_draw` sending `instrument_update` + `stroke_update`, or `move_multi` updating multiple objects at once) never drop or starve each other.
   - **Preserved Teacher badge in header (`sync.js`)**: `updateStatusUI()` now updates `#activeRoomLabel`'s text node without wiping the nested `#teacherBadge` element when connecting or joining a room.
   - **Image geometry-only payload on drag release & multi-move (`interactive.js`)**: `endPointerInteraction()` and `move_multi` now use `updatePayloadFor(category, obj)` so releasing a dragged/resized/rotated image (>96 KB data URL) sends lightweight geometry metadata instead of exceeding the 256 KB Supabase Broadcast cap.
   - **Paced chunked image transfer (`interactive.js`)**: `sendChunked()` now paces outgoing 32 KB chunks at 24 ms intervals (and raises client `eventsPerSecond` to 45) so 600 KB–1 MB photos never trigger WebSocket token-bucket drops.
   - **Cloud & IndexedDB persistence on all mutations (`interactive.js`)**: `deleteSelectedObject()`, `addFrameToBoard()`, `insertShapeCentered()`, `insertLineCentered()`, `clearDrawingsOnly()`, `addImageObject()`, and `stampProtractorRayAction()` now all trigger `scheduleCloudSave()` and `pushHistory()`.
   - **3D solids included in empty-board guard, Fit-to-Screen, and PDF export (`interactive.js`)**: `hasContent` in `loadCloudBoard()` / `restoreFromLocalBackup()` now checks `board.shapes3d.length`; `fitBoardToScreen()` includes `shapes3d`, `texts`, and `images`; and `drawContentForPdf()` renders 3D shapes and unfolded nets into the exported PDF.
2. **Smoothness & 60fps Canvas Optimizations**:
   - **Cached canvas bounding rect**: Eliminated synchronous `canvas.getBoundingClientRect()` layout reflows on every `mousemove` and `wheel` tick by caching the rect and refreshing on `resize`, `ResizeObserver`, and `visualViewport` events.
   - **Offscreen Protractor dial bitmap cache**: Cached the static protractor semi-circle, 181 degree ticks, and 38 labels onto an offscreen canvas (`getProtractorDialCanvas`), cutting protractor drag/rotate rendering cost by ~90%.
   - **Wheel-zoom event snapshot**: `handleBoardWheel()` now snapshots wheel event fields (`deltaX`, `deltaY`, `clientX`, `clientY`, `ctrlKey`, `deltaMode`) before queuing in `wheelPending` for the 50 ms timer, preventing stale DOM Event reference issues.
   - **2-finger pinch undo cleanup — CUT after review (2026-11-07):** Gemini's pinch handler popped the last undo snapshot when a second finger landed, but v4.11 never pushed a duplicate snapshot on pinch, so the pop silently undid the teacher's last action (e.g. after dragging a ruler or compass) and desynced peers. Removed before shipping; pinching now cancels the single-finger action exactly as in v4.11.
3. **Premium Minimalistic UI (`index.html` / `interactive.html`)**:
   - Consolidated the duplicate `[data-tab-panel="shapes"]` rows into a single clean contextual sub-bar with segmented `.tool-cluster` groups and a fixed `min-height: 44px` (`#contextSubBar`) so switching tools never causes vertical layout jumps.
   - Added a compact, translucent bottom-right HUD pill (`#floatingZoomHud`) restoring one-tap Zoom Out (`−`), Zoom `%` Reset (`100%`), Zoom In (`+`), and Fit to Screen (`⊡`), plus quick Prev/Next Frame stepping (`‹ F1/1 ›`).
4. **6 Modular Live-Teaching Additions (all teacher-gated, zero extra servers/accounts)**:
   - **Live Laser Pointer (`data-pen-sub="laser"`, shortcut `L`)**: Ephemeral glowing red pointer and fading 1.1 s trail under the Pen tool, streamed live to students without cluttering undo history or cloud saves.
   - **"Focus Class" / Bring Students Here (`#btnBringStudents`)**: One tap smoothly animates all connected students' viewports to the teacher's current working frame or board view (`follow_frame` broadcast).
   - **Frame Spotlight / Step-by-Step Reveal Curtain (`#btnToggleSpotlight`)**: Covers the lower portion of the active frame with an opaque shade that the teacher can drag down line-by-line during proofs and derivations (`spotlight_update` broadcast).
   - **Frame Paper Styles (`data-frame-pattern`)**: Per-frame background pattern selector in the Frames bar — **Grid** (1 cm squares), **Dots** (isometric dot grid for 3D & geometry), **Lined** (ruled notebook lines), and **Blank**.
   - **Quick Geometry & Math Symbol Bar (`data-math-sym`)**: One-tap insertion of `∠`, `°`, `△`, `⊥`, `∥`, `≅`, `∼`, `π`, `√`, `²`, `³` in the Text Box sub-bar without closing the active text editor.
   - **Universal Clone / Duplicate (`#btnDuplicateSelected`, `Ctrl/Cmd+D`)**: Clones any selected object or multi-selection (shapes, 3D solids, frames, lines, text boxes, images, strokes) with a clean offset, plus full keyboard shortcuts (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Y`, `Ctrl/Cmd+Shift+Z`, `V/P/S/F/I/T/L/E`, `[` / `]`).

## v4.11 — what is new (6 items, built on v4.10)
1. **Select tool: left-drag = select, right-drag = pan** — the v4.10
   right-drag marquee is reverted. Left-drag on empty board draws the
   dashed marquee box; right-drag pans the board in any tool; a plain
   right-click still opens the frame menu.
2. **360° rotation for 3D shapes** — drag the body of an already-selected
   shape to rotate it: sideways = spin, up/down = tilt, a full 360°+ in one
   drag with no snap-back. The rotate handle is fixed the same way (v4.10
   could only turn it 180° per drag). Dragging a shape that is not selected
   yet still moves it. Tilt visibly rotates cube, cuboid and prisms;
   cylinder, cone and hemisphere do not tilt yet (their tilt rendering is
   a follow-up); spinning them is invisible because they are symmetric.
3. **Net picker scrolls with the mouse wheel** — hovering over the 11-net
   popup + wheel scrolls the nets; outside the popup the wheel still zooms.
4. **Net picker closes on click outside** — left-click anywhere outside the
   popup closes it (a board click is swallowed, so nothing is drawn or
   selected). The Net button now toggles the popup.
5. **Re-selecting a 3D shape restores all its options + "no colour" fill**
   — clicking a shape always selects the shape, even where writing lies
   over it, so the colour / net / open / rotate / resize / delete options
   always appear. A new ✕ swatch clears all face colours, leaving the
   shape as wireframe (edges only); colouring a face again ends wireframe
   mode.
6. **Instruments land inside the working frame** — tapping Ruler, Compass
   or Protractor now places it inside the frame you are looking at (the
   frame containing the centre of the view), instead of at a fixed spot on
   the board. An instrument you placed deliberately stays where you put it.

## v4.10 — what is new (6 fixes + 3D shapes, built on v4.9)
1. **Right-drag marquee-select in Select** — a right-button drag in Select
   mode now draws a dashed marquee box and selects everything inside it
   (frames, shapes, 3D shapes, images, texts, lines, strokes), whether the
   drag started inside or outside a frame. A plain right-click still opens
   the frame menu. Panning stays on middle button / Space+drag / two-finger
   drag; right-drag in other tools (or for students) still pans.
2. **Pen thickness is a slider (1–20 px, default 4)** with a live px
   readout, replacing the Fine / Medium / Bold buttons. Highlighter still
   draws at penWidth × 4.2. Per-device, new strokes only.
3. **Pen dot cursor follows the thickness** — dot diameter = stroke width
   × 2, capped at 32px (default 4 px → 8px, as before); highlighter × 4.2.
   Colour still follows the theme.
4. **Compass: no automatic circle** — adding
   the compass no longer draws a faint locus circle; a circle appears only
   when swung a full 360°. Compass colour still borrows the pen
   colour (no separate control).
5. **Ruler selection outline uses the ruler's own pivot** (top-left corner,
   not the bounds centre), so the dashed box sits exactly on the ruler at
   any angle; the protractor uses its centre pin.
6. **Text box stays open** — the canvas mousedown now prevents the default
   focus move, so the editor no longer blurs shut the instant it opens;
   type, then click away or press Esc.
7. **3D shapes (🧊 in the left toolbar, between Instruments and Text
   box)** — 8 shapes: Cube, Cuboid, Cylinder, Cone, Sphere, Hemisphere,
   Rectangular prism, Square prism. Tap one to place it at the centre of
   the view. Isometric render with dashed hidden edges and vertex labels
   (A, B, C…) while selected. A floating toolbar under the selected shape
   has an **Open slider** (drag right to unfold into the net bit by bit,
   drag left to close — a real hinge fold, so faces never bowtie),
   **face-by-face colouring** (tap a colour, tap a face), a **Net** picker
   with all 11 nets for cube/cuboid/prisms (labelled 1-4-1 / 2-3-1 / 2-2-2
   / 3-3), **Clone** and **Delete**. Sphere and hemisphere cannot unfold
   (no slider). Rotate handle spins the shape around its vertical axis;
   corner handles scale it. 3D shapes sync over Broadcast and persist
   through cloud save / snapshots / undo / backup, like 2D shapes.

## v4.9 — what is new (1 fix, built on v4.8)
1. **Mouse wheel finally zooms (burst-aware detection)** — v4.8 read one wheel
   event at the start of each burst, so a smooth-scroll mouse sending the SAME
   tiny fractional delta on every detent (Rahul's mouse: exactly ±4.000244140625
   per tick) was read as a trackpad drag and panned the board instead of
   zooming. The board now reads the SHAPE of the burst: repeated identical
   deltas = mouse-wheel detents → zoom; a stream of varying small deltas =
   trackpad drag → pan; a lone tick with no follow-up = a mouse notch → zoom.
   The clear rules are unchanged (Ctrl+wheel pinch, line mode, |deltaY| >= 40,
   integer steps >= 10 → zoom; |deltaX| > 3 → pan), and the page scroll is
   blocked immediately on every wheel event. Trackpad two-finger drag still
   pans. Verified in the VM with Rahul's exact 20 diagnostic numbers — all 20
   zoom — plus synthetic trackpad streams that all pan (`wheel-test.js`).

## v4.4 — what is new (3 edits, built on v4.3)
1. **Unlock hold is now 1 second** (was 3 seconds). The shaded left-to-right progress bar fills in 1 s; releasing early, or moving the cursor off the unlock icon, still cancels.
2. **Select-tool marquee multi-selection** — Select tool: left-click an object selects it; left-drag starting on EMPTY board draws a dashed marquee box and, on release, selects everything whose bounds intersect the box (frames, shapes, lines, strokes, images, text boxes; instruments are never marquee-selectable). Left-drag starting ON an object moves it (or the whole multi-selection, if it is part of one). Left-drag on empty board NEVER pans any more. **Right-button hold + drag pans the board** anywhere, including on locked frames. Space+drag and two-finger drag pan remain as secondary methods. Pen/shape/line/instrument dragging are unchanged.
3. **Lock / unlock / colour all selected frames at once** — after a marquee covering several frames, right-clicking any selected frame applies the frame menu to the whole selection: Lock locks all of them, Choose colour colours all of them, and (when all selected frames are locked) Hold to unlock unlocks all of them with one 1-second right-button hold. Right-clicking a frame outside the selection affects only that frame. In a multi-move, locked frames stay put while unlocked ones move; if the drag starts on a locked frame, the move is refused with a 'Frame is locked' toast. In multi-delete, locked frames are kept and the rest are deleted. Locked flags and colours sync via frame_update and persist via the existing cloud save (same board_saves table, no new SQL).

## v4.3 — what is new (2 features, built on v4.2)
1. **Magnetic frame snapping (frames only)** — drag a frame near another
   frame and its edge locks exactly onto that frame's edge (no gap, no
   overlap) when within ~15 board px: below (top edge to the other's
   bottom edge), above, and side-by-side left/right, plus centre alignment
   when a centre is the nearest match. When a frame stacks above/below
   another, its left/centre/right edge also aligns within ~40 px, so
   same-width frames match on all four corners. A faint amber dashed guide
   line shows along the snapped edge while dragging. Holding **Alt** while
   dragging disables snapping for that drag. The snapped position is what
   is synced to peers and saved to cloud (snap happens before the move
   commit, not as a visual-only effect). Other object types do not snap.
2. **Frame lock + colour via right-click** — right-click a frame (a right
   press that barely moves; a right-drag still pans the board) to open a
   small icon menu at the cursor, dark-blue buttons with hover names:
   **Lock** (🔒) and **Choose frame colour** (🎨, swatches + custom colour
   picker). A locked frame shows a small lock badge, cannot be dragged,
   resized, rotated or deleted (Delete button/key refuse it with a
   "Frame is locked" toast, and remote deletes are refused too), and a
   right-drag starting on it pans the whole board. Drawing/writing inside
   a locked frame still works — only the frame box itself is locked.

## Run it
Open `index.html` (or `interactive.html` — the two files are identical) in
a browser, or deploy the whole folder to GitHub Pages / Netlify. Paste your
Supabase Project URL + anon key once in the sync bar, create or join a room,
and share the room link. For cloud save, also run `../supabase-cloud-save.sql`
in that Supabase project.

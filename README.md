# Grampa 3D

A 3D modelling website for 3D printing. Build or upload a model, split it into interlocking pieces that fit your printer, and download STL files. The demo is a parametric 1/10-scale RC car body.

**Use it online:** https://dliveoak.github.io/grampa-3d/

## Run it on your own computer

Double-click `start.bat`, or:

```
python serve.py
```

Then open http://localhost:8080. There is no build step. It needs internet access to load three.js, the Manifold geometry engine (both from jsDelivr, pinned versions) and the fonts. Models stay in the browser; nothing is uploaded to a server. To put it online, copy the folder to any static web host.

## What it does

- **Model**: box, cylinder, sphere, cone, tube, ring, wedge, drawn outlines (raised or spun), move/turn/resize, join, cut, overlap, wrap, mirror, undo. Work is saved in the browser.
- **Ready-made models**: a 1961 Ford Falcon body, a touring-car body, fourteen figurines (gnome, astronaut, dinosaur, dragon, unicorn, robot, rocket and more), a castle, a pirate ship, a steam train and a flying saucer. All are original, resizable, and downloadable as STL. To add one, see `js/core/library.js`.
- **Brick set**: rebuilds the model from LEGO-style bricks, checks that every brick is held by its studs, and makes a parts list, step-by-step instructions and printable bricks. Code is in `js/core/bricks.js`; color schemes are in `js/core/paint.js`.
- **Puzzle**: cuts any closed model into a 3D jigsaw puzzle, from about 4 to 60 pieces, with print plates and a separate picture-by-picture solution. Code is in `js/core/puzzle.js`; the solution page is in `js/core/solution.js`.
- **Cut by drawing**: look at the model flat from any side, draw freehand, with corners, or as a slice line, and remove that shape through the whole model or to a set depth. Can mirror the drawing, or keep only what was drawn. Scroll to zoom, right-drag to move, `Enter` to cut, `Esc` to back out. Geometry is in `js/core/carve.js`.
- **Text and pictures**: type words or open a PNG, JPG or SVG, then click a model to add the shape raised or cut in. It follows curved surfaces, can be nudged and turned, and can go on the opposite side as well. Or make it into a sign, name plate or key ring. Everything is drawn to a canvas and traced (`js/core/trace.js`), then fitted to the surface (`js/core/decal.js`); the controls are in `js/marker.js`.
- **Screw holes**: one hole of any size (plain, sunk head, nut pocket or heat-set insert), a bearing seat, or a pattern that lines up with goBILDA, REV DUO, REV ION or FRC tube. The preview turns red where a hole has no room, and those are left out. Every size and spacing is in `js/core/screws.js` with the drawing or chart it came from; the drilling is in `js/core/holes.js` and the controls in `js/driller.js`. `js/placer.js` finds the spot on the model, for this and for text.
- **FRC motor mounts** (Ready-made models): NEO V1.1, NEO 2.0, NEO Vortex, NEO 550, Kraken X60 and Kraken X44. Each is a bracket with a foot that bolts to a tube on 1/2 in spacing, or a flat plate with corner holes. Thickness and shaft height can be changed, and the panel says which screw to use so it does not bottom out in the motor. The same layouts are under Screw holes, to put a motor on a part of your own. Sizes are `MOTORS` in `js/core/screws.js`, with the drawing each came from; the shape is in `js/core/motors.js`.
- **STL**: opens binary and text files, repairs flipped or duplicate triangles and simple holes, exports binary STL in mm.
- **Split**: pick a printer and joint type. You get the pieces, a print-plate layout, an ordered assembly guide, and a ZIP of STLs.

Shortcuts: `W` `E` `R` move/turn/resize, `F` fit view, `Ctrl+Z` / `Ctrl+Y`, `Ctrl+D` duplicate, `Delete`, Shift-click to select several.

## How the splitting works (`js/core/splitter.js`)

1. **Recursive cutting.** Any piece that does not fit the printer (in any of its six axis-aligned poses) is cut by a plane, then each half is checked again. The cuts form a tree, and reading it backwards gives an assembly order that always works.
2. **Choosing the plane.** Up to 97 positions per axis are scored on pieces needed, seam size, balance, whether it slices off stray bits, and whether the plane would slice an existing joint. The best 14 get a real joint layout and the winner is the one with the strongest joints.
3. **Dovetails.** The cut is a jigsaw-shaped curtain extruded along the assembly direction. Because one curtain shapes both sides, the halves can always slide together. A column map (wall thickness and layer count seen along that direction) finds where the wall is continuous enough for a tab.
4. **Pegs and pins.** Round pegs go in material about 10 mm thick or more; thinner walls get flat tongues that run along the wall, like biscuit joints. The cross-section is overlapped at several depths, then shrunk by the peg's radius, gap and minimum wall, which leaves exactly the places a socket is safe. Connectors are spread as far apart as that area allows; a lone round peg is hexagonal so it cannot twist. Walls too thin for a tongue (under about 2.7 mm at a 0.2 mm gap) fall back to dovetails.
5. **Tubes inside, with pins.** For hollow shells such as car bodies. Short tubes are built onto the inside wall on both sides of each cut, with a foot that keeps them attached where the wall slopes, and a loose pin runs through each pair. To tell inside from outside, the surface is marked on a coarse 3D grid and every cell looks out in 26 directions. Anything that would poke through the wall is trimmed away, and a tube is refused if its bore could reach the outside. Joint size sets the tube's outer diameter. Solid models have no inside wall, so there the pins go into the material.
6. **Screws and nuts** (`js/core/bolts.js`). M3, M4, M5, #8-32, #10-32 or 1/4-20. The sizes here are for M4; for the others the whole joint is scaled to suit the screw and its nut. One piece is extended 14 mm past the cut so it overlaps the next, with a 4.6 mm hole through both layers (at a 0.2 mm gap). Walls under 9 mm get a tab added on the inside, with a pocket that stops the nut turning. Walls of 9 to 22 mm are stepped, each piece keeping half the thickness, with the head and nut sunk in. Thicker material gets a flap let into the surface, and the nut slides into a slot from the cut face before the pieces go together. The splitter lists the screw lengths to buy. A spot is refused if the wall is too steep, or if a screwdriver, screw head or nut would hit something; a seam with no good spot gets loose pins or tabs instead.
7. **Symmetry.** The splitter compares how thick the model is either side of each upright plane to find where it mirrors. Cuts across that plane go dead centre or in mirrored pairs, and a pair of twin pieces always gets the same cuts and joints: the second twin is flipped onto the first, cut, and flipped back. Side limbs with a narrow neck (arms, ears) come off first as a pair and go back on with pins. Untick **Keep it symmetrical** for the fewest pieces.
8. **Fit check.** Each joint is tested on the finished geometry: no overlap when seated, none at sampled positions along the slide, and dovetails must collide when pulled straight apart.

## Limits

- The Falcon is modelled by eye from published dimensions and photographs, not from factory drawings. Check wheelbase and body-post positions against your chassis.
- Inside tubes stick into the hollow by about 9 mm. On an RC body, check that they clear the wheels and chassis; you can move a cut by hand if not.
- Robot kit patterns follow published drawings and have been checked in software, not yet against real parts. Print a small piece first. goBILDA's drawing marks its pattern as patented; only the plain grid and bearing positions are used here, not its slots. REV ION's splined bore is replaced by a plain 1.125 in bearing seat.
- Motor mounts are checked in software against stand-in motors built from the makers' drawings, not yet with real ones. They are for light loads and trying things out: a printed mount can soften next to a hot motor, and belts or chains pull hard. The wires are not modelled, so turn the motor to point them away from the foot.
- Holes need a fairly flat spot, and at least 1.2 mm of plastic around them.
- Screw tabs reach about 6 to 10 mm into the hollow with M4, and more with bigger screws, plus the end of the screw. Check that they clear the wheels and chassis.
- After a drawn cut, a ready-made model loses its shape settings (length, wall and so on), because it is no longer that shape. Undo brings them back.
- Only limbs with a real neck come off. Arms that melt into the body, like the teddy bear's, stay on. Models that already fit the printer are left whole.
- Cuts are flat and square to the X, Y and Z axes. Turn the model first if you want a slanted cut.
- On thin shells, near-vertical side walls meet edge to edge; the dovetails sit in the roof, bonnet and bottom lip. Glue helps there.
- In 3 mm walls a tongue is only about 1 mm thick. It lines the pieces up and gives glue a grip, but dovetails or thicker walls are stronger.
- The fit check is geometric. Print two small neighbouring pieces first to tune the gap for your printer.
- STLs with badly broken surfaces can be viewed but not split.

## How brick sets work (`js/core/bricks.js`)

1. The model is measured on a grid of brick-sized cells with vertical rays. Thin features such as sails are kept if they stand out sharply from their neighbours; hollow shells such as car bodies are filled in.
2. Each layer is tiled with standard bricks, preferring large ones that cross the joints in the layer below.
3. The set is checked as a network of studs. Loose groups are re-tiled, then tied with an extra brick above or below, and each tie is kept only if it helps.
4. Bricks that hang free until a later layer are found, and the instructions say when they are joined.

**The fit test** (Ready-made models, or the Brick set tab) is one print with 48 parts: eight levels of tightness, each in several sizes, at full brick height and at plate height. Dots on the side show the level. You can print just some of the levels; the Brick set tab has a short one with 6, 7 and 8 dots. Whichever clicks together best is the number to choose under Brick fit; the choice is remembered in the browser. Levels are `FIT_LEVELS` in `js/core/bricks.js`.

**Print plates** lay every brick flat, studs up, on your printer's bed: one STL if they all fit, otherwise a ZIP with one numbered STL per plate. By default no plate mixes colors.

Printed bricks use the standard 8 mm pitch, 9.6 mm height and 4.8 mm studs. LEGO® is a trademark of the LEGO Group, which does not sponsor or endorse this project.

## How puzzles work (`js/core/puzzle.js`)

1. A copy of the model is resized. A hollow shell such as a car body is filled, so the pieces are chunky; its outside does not change.
2. It is sliced into flat layers, and each layer is cut into jigsaw pieces with knobs. Seams are placed so they miss the ones in the layer below.
3. Crumbs left by the cuts are joined to a neighbour. Pegs in four shapes link each layer to the next.
4. Every cut is level or straight up and down, so each piece goes in by moving straight down (or straight up, for a part that hangs free, such as a hand). The order comes from which piece lies above which. If no order works, or two pieces overlap, it is cut again a different way.

A thin part may have no room for a knob or peg. The site says how many pieces that affects; a dab of glue holds them. Pieces with overhangs still need supports. The gap between pieces (0.15 mm on each side at first) has not been test-printed yet, so try two pieces before printing them all.

## What comes next

See [PLAN.md](PLAN.md).

## Tests

With the server running, open http://localhost:8080/tests.html. Cases run side by side in the background; add `?only=falcon` to run part of it, or `?only=falcon,signs` for several parts.

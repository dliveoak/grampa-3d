# Plan

Features to add to Grampa 3D, in the order to build them. Each phase ends with something usable on its own, with tests in `js/tests.js`, a README entry and a try-out in the browser.

**Size** is a rough guide to how much there is to build: S is a few controls on top of code that exists, M is a new module, L is a new module plus new controls in the 3D view.

| Phase | What you get | Size |
|---|---|---|
| 1 | Text and pictures (**built**) | L |
| 2 | Robot kit hole patterns and more screw sizes (**built**) | L |
| 3 | Fit tests for holes, shafts and nuts | S |
| 4 | Parts generator and motor mounts (**NEO and Kraken mounts built**) | L |
| 5 | Pocketing, size check, weight and cost | M |
| 6 | Magnets, hollowing out and lids | M |
| 7 | Lithophanes, cookie cutters and stamps | M |
| 8 | Jigsaw puzzles (**built**), moving joints and mashups | L |
| 9 | Low-poly and Voronoi styles | M |
| 10 | Marble run | M |
| 11 | Share links | S to L |

The order puts shared parts first. Phase 1 makes the "click a spot on the model" tool that phases 2, 4, 6 and 8 need. Phase 2 makes the screw table that phases 3 and 4 need. Robotics comes before the purely fun phases because a team can use it during a season.

## 1. Text and pictures (built)

Put words, team numbers, logos and drawings on any model, or print them on their own.

- **Lettering.** Type text, choose a font and size. Several lines, any language the computer has a font for.
- **Pictures.** Open a PNG, JPG or SVG. Dark parts, light parts or everything but the background becomes the shape, with a slider and a live preview.
- **On a model.** Move over the model to see where it will go, click to place it, then turn, resize or nudge it. It can go on the opposite side too. Raised, or cut in, by a chosen depth. It follows curved surfaces such as a car door or a rocket.
- **On its own.** No base, a rounded plate, or a base that follows the outline, with an optional hole for a key ring. This also covers **name and number plates**.
- **How.** Text and pictures share one path: draw to a canvas, trace the edges, build outlines, extrude. Code in `js/core/trace.js`, `js/core/decal.js` and `js/marker.js`.
- **Left for later.** Lettering as a separate part, for printing in two colors.
- **Done when** a team number goes on the RC car door and hood, raised and cut in, stays one solid, and still splits for printing.

## 2. Robot kit hole patterns and more screw sizes (built)

- **Screw table.** One list used everywhere: M3 and M4 (FTC), #10-32 and 1/4-20 (FRC), then M5 and #8-32, each with a close-fit hole (plus an adjustable allowance for the printer), head recess, nut pocket and heat-set insert hole. The M4 joint in `js/core/bolts.js` moves onto it, so split seams can use any size.
- **Single holes.** Click a face to add a hole of any size: plain, sunk head, nut pocket or insert.
- **Hole patterns.** Click a face to lay a grid that matches a robot kit. FTC and FRC come first: goBILDA and REV for FTC, then FRC tubing and bearing holes. VEX can follow later. Choose rows and columns; holes that would break through an edge are left out.
- **First step:** take every pitch and hole size from the makers' own drawings, and record the source beside each number.
- **Checked:** every pattern matches its published numbers to within 0.02 mm in the finished model. Still to do: hold a print against real parts.
- **Left for later.** goBILDA's slots (its drawing marks the pattern as patented), REV ION's splined bore, and VEX.

## 3. Fit tests for holes, shafts and nuts

- One small print per kind: screw holes, nut pockets, heat-set inserts, hex shafts and bearings, each in steps of 0.1 mm with raised labels (from phase 1).
- The size that worked is remembered in the browser and used by phases 2 and 4, as the brick fit is now.

## 4. Parts generator and motor mounts

- **Parts:** spacers, hex-shaft hubs, gears, belt pulleys and chain sprockets, in that order. Each is a normal ready-made model with settings on the right.
- **Mounts:** NEO and Kraken motor mounts are **built**. Still to do: FTC motors, servos, cameras and sensors, using the hole patterns from phase 2. Start with the few parts the team really uses.
- **Checks:** two gears turned through a full tooth must touch but never overlap; pulleys and sprockets are compared with the published tooth shape.
- **Caution to show in the app:** printed gears and hubs are for light loads and trying things out.

## 5. Pocketing, size check, weight and cost

- **Pocketing:** pick a flat plate and cut a triangle pattern, leaving a border and solid material around every hole. Shows weight before and after.
- **Size check:** a see-through box at the size limit, with a warning and how far over the model is. Limits come from the current season's rules and can be typed in.
- **Weight, cost and time:** weight from volume, material, walls and infill; cost from the price of a spool. Print time is a rough estimate, and labelled as one, because only a slicer knows.

## 6. Magnets, hollowing out and lids

- **Magnet joints:** a new joint type when splitting, with pockets for common disc magnets, and a mark on each side so the poles face the right way.
- **Hollow out:** give any model walls of a chosen thickness. Needs a grid-based inset to work on sculpted shapes, the same method the figurines use.
- **Uses:** piggy bank (coin slot), planter (drain holes), lamp (thin walls), box with a screw-on lid.

## 7. Lithophanes, cookie cutters and stamps

- **Lithophane:** a photo becomes a panel whose thickness follows the picture. Flat, curved or a full lampshade.
- **Cookie cutter:** an outline from the drawing tool or a picture becomes a cutter with a thin edge and a wide rim.
- **Stamp:** the shape from phase 1, mirrored, on a handle.

## 8. Jigsaw puzzles, moving joints and mashups

- **Jigsaw (built):** the Puzzle tab cuts a model into interlocking pieces, with a slider for how many. Still to do: a test print to confirm the gap.
- **Moving joints:** click a neck, shoulder or hip to add a ball joint or hinge that prints in place. Uses the limb finder from the splitter, and needs its own fit test for the gap.
- **Mashups:** cut two models, put the parts together, and get a joint that fits both. Uses the splitter's pins and the click tool.

## 9. Low-poly and Voronoi styles

- **Low-poly:** fewer, larger flat faces, with a slider.
- **Voronoi:** an open web over a hollowed model (needs phase 6). Checked so that no strand is too thin to print and nothing floats loose.

## 10. Marble run

- Straights, curves, ramps, funnels and towers that share one connector. The connector's fit is set by a fit test.

## 11. Share links

- **Small models:** ready-made models and their settings fit in the link itself. Nothing is stored anywhere. (S)
- **Uploaded or edited models:** these are too big for a link and need a server to store files. That means an account with a hosting service, possible costs, and rules on what gets stored, so it needs a decision before any work starts. (L)

## Settled

- Robotics features are mainly for FTC and FRC teams.

## Things to settle

- Which screws, inserts and magnets are on hand.
- Whether share links should stay link-only.

# Floor Plate Generator

Set a floor plate boundary, a number of units and a unit mix. It returns up to four plans built from a knowledge graph of your drawn plates, units and rooms.

<!-- demo-gif:start -->
<p align="center">
  <img src="docs/demo.gif" alt="Floor Plate Generator: switching plate shapes, unit counts and plan options, reshaping the boundary, then the knowledge graph" width="100%">
</p>
<!-- demo-gif:end -->

**To run it:** open `index.html`. It is one self-contained file, with the graph embedded as JSON. It needs no server, no install and no internet.

## Using it

- **Boundary:** pick a preset, click *Draw*, or import a closed polyline from an ASCII DXF. Drag a corner to reshape it, double-click a corner to delete it, double-click an edge to add one. Any angle works.
- **Plate area:** scales the boundary to that area.
- **Units per floor:** changes the total and keeps your mix in proportion.
- **Unit mix:** the count and size of each type, Studio to 5BHK. Sizes start at the median of your drawings. Each unit's size includes its internal walls and balcony.
- **Options:** the dot on each is green when every unit passes, amber when one has several notes, and red when something fails.
- **Export:** a double-line DXF, a plan file for the Parametric Planner (import it there to keep dragging walls and changing BHKs), SVG, or the result as JSON.

Click a unit to see its rooms, its problems and which drawn unit its layout came from. That link opens the unit in the graph.

## How a plan is made

1. **Frame.** The plate is straightened on the direction carrying most of its edge length.
2. **Wings.** The largest rectangles in the plate become a hub and arms.
3. **Core.** Lifts, stairs and corridor are sized from the data: one lift per 2 units (median of the traced plates), 2 stairs, corridor about 2.1 m. Plates under 260 m² get one stair and can get one lift, as your slim towers do.
4. **Zones.** Around the corridor: bands either side, end caps, flats behind the core, and wings. A wing narrower than 18 m is loaded on one side only, because double-loading it would leave flats shallower than the 8 to 11 m the drawings use.
5. **Slots.** Each zone is cut into unit spaces by area. Layouts are ranked on area against the brief, façade against what the type needs, and depth.
6. **Rooms.** Every drawn unit of the right BHK is warped into the slot in all 8 orientations. Wet rooms and passages hold their size and habitable rooms take up the difference. Rule-built layouts compete too, and win only when no drawn unit fits.
7. **Wall nudge.** On the leading plans, the walls of failing rooms are moved in steps, keeping any move that improves the flat. This is the planner's wall drag, run automatically.
8. **Checks.** Doors, circulation, daylight, programme and room sizes use the same rules as the Parametric Planner.

## The knowledge graph

725 nodes and 2,203 links, in `data/knowledge_graph.json` and embedded in `index.html`.

| Layer | What it holds | How far to trust it |
|---|---|---|
| **traced** | 3 plates, 16 units, 247 rooms, cores: doors, adjacency, façade, which core element serves which unit, which units share a wall | Most certain. Traced room by room, and you confirmed the readings |
| **drawn** | 20 plates and 138 units from the PIVOT CAD set; room sizes from 6,018 labels | Good for statistics. Rooms are often unnamed, so only 2 units are clean enough to use as layouts |
| **rule** | PIVOT rule graph (room, unit, floorplate) and the planner's functional rules | As curated in those projects |
| **derived** | Room and unit types, door and adjacency patterns | Computed from the layers above |

The generator uses the graph directly: 12 unit layouts, size statistics per room and unit type, door rules and core sizes. The *Data* tab shows all of these numbers, along with the drawn units that were turned down and why.

## How well it works

Measured by `tests/`. The first check runs the plan through the Parametric Planner's own engine, not the generator's.

| Test | Result |
|---|---|
| 11 orthogonal shapes, 18 realistic briefs, in the planner's own check | 87 of 105 units pass |
| Same plans: overlaps in the planner | 0 |
| 150 random plates and briefs, many deliberately unreasonable, in the generator's check | 587 of 891 units pass, 0 crashes, 0 units lost, slowest 2.3 s, 8 with no layout |
| Exported DXFs in ezdxf | 0 audit errors |

**Where it is good:** slabs, point blocks, L, trapezium, chamfered, skewed and irregular four-sided plates, sized for their mix.

**Where it is weak:**
- **Few layouts.** 12 is a small library. There is 1 for 4BHK and 2 for 5BHK, and none for Studio, so those lean on warping and rule-built layouts. Rule-built flats follow the data's patterns but are plainer than drawn ones.
- **H, cross and triangle plates, and tight briefs.** Expect some rooms below minimum size. The report lists them. Look at other options, change the count, or enlarge the plate.
- **Angled wings.** A plate like plate 2 is straightened on one direction, so the other wings get clipped rooms rather than walls parallel to their own edges.
- **Kitchens.** Many interior kitchens are vented by a duct, as some drawn plates do. Treat this as a design call, not a checked ventilation answer.
- **Not checked:** structure, fire travel distance, and local byelaws. Lift counts come from units per lift, not traffic analysis.

## Rebuilding

```bash
node tools/build_kg.js
node tools/build_html.js
node tests/generator.test.js
node tests/stress.js 150
```

`build_kg.js` reads the planner seeds and PIVOT data from the folders next to this one (`../parametric_planner`, `../handover`, `../pivot-rules`), so it only runs in the original workspace. `build_html.js` and the tests run from the zip. The planner part of the test suite is skipped when the planner is not beside this folder.

| File | Purpose |
|---|---|
| `index.html` | The app, self-contained |
| `data/knowledge_graph.json` | The graph, on its own for other tools |
| `src/generator.js` | Layout engine |
| `src/render.js` | Walls, SVG, DXF, planner plan file |
| `src/graph.js` | Graph explorer |
| `src/app.js`, `app.html`, `app.css` | Interface |
| `tests/` | Test suite, stress test and test briefs |

## Repository

- **Run:** open `index.html` (or double-click `START.bat`). It needs no server.
- **Deploy:** pushing to `main` runs the tests and publishes the app to GitHub Pages (`.github/workflows/pages.yml`). Turn Pages on once under *Settings → Pages → Source: GitHub Actions*.
- **Test:** `npm test` runs the generator tests and a 40-plate stress run (Node 16+, no dependencies). CI also checks that `index.html` is exactly what `tools/build_html.js` builds from `src/`, so edit `src/` and rebuild rather than editing `index.html`.
- **Branches:** `main` is the working app (tag `v1.0.0`); `develop` takes the next changes before they are merged.
- **The planner check:** the test suite's independent check runs the plans through the Parametric Planner's engine. It runs only when the planner sits beside this folder, so CI skips it. To run it, and to rebuild the graph with `tools/build_kg.js`, recreate the original workspace from the archives:
  1. clone `PIVOT` (it holds `handover/` and `pivot-rules/`);
  2. inside it, clone `Parametric-Planner` as `parametric_planner/` and this repository as `floorplan_graph/`.
- **Review sheet:** `node tools/sheet.js` renders every test brief to `data/sheet.html` (not committed; the archive has a copy under `release-assets/`).

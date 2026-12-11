---
name: game-eye
description: See Harbor Vale the way a player does. Builds the game, plays it in a headless browser, photographs a tour of viewpoints (streets, night, rain, driving, first person, airstrip, interiors), measures draw calls and triangles, flags broken frames automatically and lays everything out on one contact sheet, with before/after comparison. Use it to check any visual or gameplay change, to hunt for things that look wrong, and in a fix → look → fix loop until the game meets the quality bar below.
---

# game-eye

A look-fix-look loop for this game. The tool takes the pictures; you judge them against the quality bar.

## 1. Take a baseline

```bash
node .claude/skills/game-eye/eye.mjs --tag base            # ~4–6 min on the software GPU
```

- It rebuilds `dist/` when `src/` is newer, starts its own `vite preview` on port 4190 and stops it at the end.
- Output goes to `tests/qa/out/eye/<tag>/`:
  - one PNG per view
  - `sheet.png`, every view on one page
  - `report.md` and `report.json`
- The exit code is 1 when any view has an error-level finding.

## 2. Look at the pictures

- Read `sheet.png` first, then the full-size PNG of each view you care about.
- Check each view against its `look` line in the tour and against the quality bar.
- Read `report.md` for the automatic findings:
  - page errors
  - black, blank or fogged-out frames
  - magenta (missing texture)
  - frames that are too dark, blown out, flat or grey
  - draw-call and triangle budgets
  - the player falling through the world
- Write down each problem as **what you see → the likely cause in code**.

## 3. Fix, then look again

1. Make the change.
2. Run `npx tsc --noEmit`.
3. Re-shoot only the views that matter, compared against the baseline:
   ```bash
   node .claude/skills/game-eye/eye.mjs --tag fix1 --only market-day,night-street --compare base
   ```
4. Read `compare.png`: before on the left, after on the right, with the change in calls and triangles.
5. Repeat until the views pass. Then run the whole tour once more, compared against `base`, so you catch regressions elsewhere.
6. Finish with the regular QA suites (`npm run qa`, `npm run qa:flight`, `npm run qa:ch3`).

## Options

| Option | Meaning |
|---|---|
| `--tour <name or file.json>` | Tour in `tours/` (default `default`) |
| `--views '<json array>'` | An ad-hoc tour (same fields as below) |
| `--only a,b` | Only these view names |
| `--compare <tag>` | Also write `compare.png` against an earlier run |
| `--preset low\|medium\|high\|ultra` | Graphics preset (default `high`) |
| `--size 1280x720` | Viewport (default 960x540) |
| `--build` | Force a rebuild |
| `--no-build` | Use `dist/` as it is (e.g. a baseline built from stashed changes) |
| `--profile [frames]` | Also measure CPU ms per game system (render, peds, physics, env, probe…) and draw calls / triangles per pass (main, shadow, reflection probe), averaged over 40 frames. Compare runs; absolute ms come from a slow software CPU |
| `--eval file.js [--at x,z,heading]` | Run `async (g, THREE) => value` (g = the Game) in the live page, print the JSON and exit: inspect the scene while debugging |
| `--list` | Print the named locations and interiors, then exit |

### View fields

- `name` (required).
- Where:
  - `at`: a location id from `--list`, with optional offsets `dx`/`dz`;
  - or `x`, `z`;
  - or `interior`: an interior id.
- `heading` in radians. The default is the location's road direction.
- `hour` (default 10), `weather` (`clear|rain|fog`).
- `drive`: a vehicle kind (`sedan`, `auto`, `coupe`, `police`, `van`, `random`), or `plane`.
- `pov: true` for first person.
- `pitch` and `yaw` (radians) to aim the camera.
- `call`: a JS expression run with `g` (the Game) before the shot, e.g. `"g.debugVehicles(['auto','bus','truck'], 12)"` for a vehicle lineup.
- `keys: [{ "key": "KeyW", "ms": 2000 }]` to hold keys before the shot.
- `frames`: rendered frames to wait before the shot (default 40, since game time crawls on the software GPU), and `wait`, a minimum in ms (default 4000).
- `hud: false` to hide the HUD. `dialogue: true` keeps story dialogue on screen (it is closed by default).
- `look`: what a human should check in this view.
- `maxCalls` and `maxTris` to override the budgets (850 calls, 7M triangles).

## Optimising

1. Run `--profile --tag perf0` for a baseline.
2. Change one thing.
3. Run `--profile --tag perf1 --compare perf0`.
4. Keep the change only if the CPU or call counts drop **and** `compare.png` looks identical.

## Quality bar

A view is up to standard when all of these hold:

1. No page errors, no magenta, no black or blank frame. `report.md` has no **error** lines.
2. **Grounded:** people, vehicles, poles and props stand on the ground. Nothing floats, sinks, intersects a wall or stands in a traffic lane where it shouldn't.
3. **Scale:** doors about 2.1 m, storeys about 3 m, cars about 4.5 m long, people 1.5–1.85 m. In first person the eye is about 1.6 m.
4. **Real-world layout for Bhiwadi:**
   - Street lights at the kerb or the median, with arms over the road.
   - Shops with shutters and signs at ground floor.
   - Balconies, sunshades and window grilles on homes.
   - Mixed two-wheelers, autos, cars and trucks.
5. **Lighting reads:**
   - Day: mean luminance about 0.25–0.55 and clear shadows.
   - Night: dark sky with visible lamp pools and lit windows. The road must be readable.
   - Golden hour: warm light, and the sky isn't clipped.
6. **Materials:**
   - Roads, walls and ground show texture, not flat colour.
   - Wet roads reflect in rain.
   - No obviously repeating tile patterns up close.
7. **Variety:** no row of identical buildings, cars or people in one view.
8. **Budget:** on `high`, at most 850 draw calls and 7M triangles per view. These counts include the shadow and reflection passes. Watch for jumps against the baseline in `compare.png`.

## Notes

- The headless browser renders on SwiftShader (software) at 1–3 fps. Frame rate and `qualityDrop` here say nothing about a real GPU. Draw calls and triangles do carry over.
- QA hooks come from `?qa=1`: `window.__harborVale` is the Game, `window.__THREE` is three.js. The useful ones are `debugTeleport`, `debugLocations`, `debugSpawnCar`, `debugDriveNearest`, `debugFlyNearestPlane`, `debugEnterInterior`, `debugVehicles`, `debugLineup`, `setHour`, `setWeather` and `debugState`.
- Story dialogue locks the controls. The tool clears it with Enter, or Digit2 when choices are shown.
- Add a new tour file in `tours/` for a focused check, such as all vehicle kinds in a row (`debugVehicles`).

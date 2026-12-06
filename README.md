# Harbor Vale

An original open-world action game for the browser, built with **Three.js** and **Jolt Physics**.

You play **Mara Quinn**, a freelance courier in the coastal city of Harbor Vale. A triple-rate rush job
puts a sealed case in her hands that nobody admits ordering, and pulls her into a smuggling ring.

> This is the **first playable vertical slice**: the open world, driving, on-foot movement, police
> attention, HUD, phone, courier jobs, and **Chapter 1, “Wrong Package”**, playable start to finish.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check (tsc --noEmit) + production build into dist/
npm run preview    # serve dist/
```

Requires a browser with WebGL2 and WebAssembly (current Chrome, Edge, Firefox, Safari).

## Controls

| Action | Keyboard / mouse | Gamepad | Touch |
| --- | --- | --- | --- |
| Move / steer | W A S D | Left stick | Left joystick |
| Camera | Mouse (click the view to capture) | Right stick | Drag on the right side |
| Accelerate / brake / reverse | W / S | RT / LT | GAS / BRAKE |
| Sprint | Shift | B or L3 | RUN |
| Jump / handbrake | Space | A | JUMP / DRIFT |
| Get in / out, interact | E or F | Y | ACT / EXIT |
| Horn · look behind · flip car | H · Q · R | LB · RB · X | |
| Phone | Tab or P | Back / View | 📱 |
| Pause | Esc | Start | ❚❚ |
| Dialogue choices | 1 2 3, or arrows + Enter | D-pad + A | Tap |
| Mute | M | | |

## What is in the slice

- **World:** a 1.6 km × 1.6 km city: downtown towers, Westside, the harbour with three drivable piers,
  container stacks and a gantry crane, the Hillcrest plateau up a hill road, a ring highway, Vale
  Airfield, and Gull Rock island with a lighthouse (visible; the boat comes later).
- **Day/night and weather:** a 16-minute day, procedural sky with clouds and stars, sun and moon
  shadows, lit windows and street lamps at night, and clear / cloudy / rain / fog weather with wet roads.
- **Physics (Jolt):** heightfield terrain built from the same samples as the visible mesh, wheeled
  vehicles (suspension, 4-wheel drive with a limited-slip differential, anti-roll bars), a
  `CharacterVirtual` for Mara (slopes, steps, coyote time, jump buffering), and pedestrians that
  turn into rigid bodies when hit.
- **Systems:** ambient traffic and pedestrians, a five-star police attention system with pursuit AI
  on the road graph (A*), busted / down-and-out flows, courier side jobs, a phone (story, jobs,
  taxi, map, messages, save), and versioned local saves with checkpoints.
- **Story:** Chapter 1 with a three-way choice that feeds the three endings (Protect, Cash out, Expose).

See [`docs/GDD.md`](docs/GDD.md) for the design, campaign outline and roadmap.

## Project layout

```
src/
  core/        Game loop and orchestration, event bus, save system, math helpers
  physics/     Jolt setup, layers, queries
  world/       City layout data, terrain, city builder, sky/weather/water, markers, textures
  vehicles/    Jolt wheeled vehicle + procedural car models
  player/      CharacterVirtual controller + procedural humanoid
  camera/      Third-person camera rig
  input/       Keyboard/mouse, gamepad and touch input
  ai/          Road graph, AI driver, traffic, police, pedestrians
  gameplay/    Wanted level, courier jobs
  story/       Mission runner, chapter scripts, campaign outline
  ui/          HUD, minimap, dialogue, phone, menus
  audio/       Procedural WebAudio
tests/qa/      Browser smoke test (Playwright)
```

## QA

With the dev server running:

```bash
npm run qa                 # plays Chapter 1 through the real input path and checks each system
QA_CHOICE=1 npm run qa     # take Silas Crane's deal instead (2 = depot, 3 = open the case)
```

The test needs Playwright with Chromium available. Screenshots go to `tests/qa/out/`.

All art, audio, names, places and story in this project are original.

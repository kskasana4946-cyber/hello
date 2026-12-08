# Harbor Vale — Game Design Document

_Status: vertical slice (Chapters 1-3 playable, ten enterable interiors). Living document._

## 1. Pitch

A compact, original open-world action game in a fictional coastal city. You are **Mara Quinn**, a
freelance courier who is good at getting things across town and bad at not asking questions. One
wrong package drags her between a smuggler, a city that is quietly for sale, and a police force that
is never sure which side she is on.

**Pillars**
1. **The city is the level.** Every mission uses real streets, piers and hills, not separate maps.
2. **Driving feels physical.** Jolt vehicles with weight, suspension and grip. Arcade assists keep it fun.
3. **Choices accumulate.** Small decisions across 12 chapters decide one of three endings.
4. **Courier life is the core loop.** Pick up, deliver, get paid, and get noticed when reckless.

## 2. Setting: Harbor Vale

| District | Character | Gameplay use |
| --- | --- | --- |
| Downtown | Glass towers, Trade Tower, hospital | Dense traffic, tight corners, police HQ |
| Westside | Brick offices, Quinn & Co. depot | Home base, job board |
| Harbor | Warehouses, piers 5-7, containers, crane | Smuggling, cannery, chases |
| Hillcrest | Hilltop houses, Ridge Lookout | Mara's apartment, climbing drives |
| Ring highway | Fast loop around the city | Pursuits, quick travel |
| Vale Airfield | Runway, hangars, tower | Act 2 set pieces |
| Gull Rock | Island lighthouse | Act 1 finale by boat |
| Bayfront beach | Southwest sands, bistro | Swimming, side jobs |

## 3. Characters (all original)

- **Mara Quinn**: courier, early thirties, dry humour, owes the depot more favours than money.
- **Juno Park**: dispatcher at Quinn & Co., Mara's closest friend and the voice in her ear.
- **Silas Crane**: polite, patient smuggler who runs freight through the old cannery.
- **Ines Varga**: dock clerk at Pier 7, later revealed as an undercover detective.
- **Teo**: Saltmarket dock hand who sees everything and says nothing.

## 4. Campaign (3 acts, 12 chapters)

| # | Act | Title | Summary |
| --- | --- | --- | --- |
| 1 | I | **Wrong Package** ✅ playable | A rush job, a sealed case, a fake recipient, and a call from Silas Crane. |
| 2 | I | Night Shift | A tracker in the case leads to a van that leaves Bay 7 every night. Tail it, photograph the crates, and meet the clerk who is really Inspector Ines Varga. (Playable.) |
| 3 | I | Second Signature | A council aide makes an offer. Juno is followed home. |
| 4 | I | Gull Rock | First boat run to the lighthouse island, where the ledgers were printed. |
| 5 | II | Ballast | "Clean" deliveries for Crane, each route passing a police checkpoint. |
| 6 | II | Night Market | Ines asks Mara to wear a wire at the harbour auction. |
| 7 | II | Runway Lights | A cargo plane at Vale Airfield is loaded with something called fish. |
| 8 | II | Burned Route | The depot is torched; Mara decides who she still trusts. |
| 9 | III | Storm Warning | A storm closes the harbour as Crane moves the last shipment. |
| 10 | III | Council Floor | Evidence goes into City Hall, or is sold in its car park. |
| 11 | III | Breakwater | A city-wide chase as every faction closes in. |
| 12 | III | Last Delivery | One last package decides how Harbor Vale remembers Mara. |

### Endings (alignment-driven)

Each major choice adds a point to **Protect**, **Cash out** or **Expose**. The highest total at
Chapter 12 (with a final choice that can swing it) selects the ending:

- **Harbor Light (Protect):** evidence goes to the harbour commission; the city slowly improves.
- **Clean Exit (Cash out):** Mara takes Crane's money and the morning ferry; nothing changes.
- **Front Page (Expose):** every name goes public; the council falls and the harbour burns for a week.

### Chapter 1 flow (as implemented)

1. Title card → Juno's call at the depot.
2. Get in the courier hatchback → drive to Saltmarket Warehouse.
3. On foot: collect the case from Teo at the dock.
4. **Timed** (150 s): deliver to Pier 7.
5. Talk to Ines: no Halvorsen on this pier. Unknown caller (Silas Crane).
6. **Choice:** Cannery deal (Cash out), back to the depot (Protect), or open it (Expose).
7. Branches: drop at the cannery and get caught in a raid, or get flagged by police on the way to the depot.
8. Lose a two-star wanted level.
9. Deliver to the depot (Protect / Expose branches), get paid.
10. Drive home to Hillcrest Terrace → chapter summary → free roam with courier jobs.

Checkpoints: depot, warehouse (in car), Pier 7, after the branch. Failure (timer, busted, downed)
restarts at the last checkpoint.

## 5. Core systems

### Movement and driving
- On foot: camera-relative, walk 5 m/s, sprint 8.2 m/s (stamina), jump, swim at the surface.
- Cars: Jolt `WheeledVehicleController`, 4WD 40/60 split, limited-slip, anti-roll bars, pitch/roll
  limit. Arcade assists: speed-sensitive steering, soft speed limiter, drag and downforce, automatic
  brake-then-reverse. Impacts (unexplained Δv) damage the car; a dead engine needs another ride.
- Five car types: courier hatch, sedan, cargo van, GT coupe, police interceptor.

### Police attention (wanted level)
- Heat thresholds for 1-5 stars: 10 / 40 / 90 / 160 / 250.
- Sources: hitting pedestrians (30), witnessed car theft (15), stealing a cruiser (60), ramming
  police (30), reckless crashes (6), speeding past a patrol car (12).
- Police cars = star count. They path on the road graph (A*) and switch to direct pursuit
  within 45 m. Line of sight is ray-tested against world geometry.
- Losing stars: stay unseen for `9 + 4 × stars` seconds per star; stars flash while searching.
- Busted: stopped next to a cruiser for about 2.6 s → bail is 10% of cash (minimum $50).

### Courier jobs (core loop)
- Phone → Courier jobs, or the job board at the depot. Pickup is near you, drop-off is at least 250 m away.
- Pay = $60 + distance × 0.18. Beat par time for +50%. Hard crashes dent the parcel (up to −80%).

### Health, stamina, failure
- Health regenerates after 7 s without damage. Car hits and long falls hurt.
- Down and out → Vale General ($100 bill). During a mission → retry from checkpoint.

### Phone
Story (chapter list and alignment), courier jobs, taxi ($25 fast travel, not while wanted), full map,
messages, save.

### Day/night and weather
16-minute day (40 s per game hour). Weather changes about every 4 game hours: clear 45%, cloudy 25%,
rain 18%, fog 12%. Night lights windows, lamps, headlights and the lighthouse beam.

### Saving
Versioned `localStorage` save (`harborvale.save`): chapter, checkpoint path, flags, alignment, cash,
time, position, stats, messages. Autosaves at every checkpoint and chapter end; manual save from the
phone or pause menu. Settings are saved separately.

## 6. UI and accessibility
- HUD: tracker (top-left), cash / wanted / clock (top-right), minimap + HP / stamina / car bars
  (bottom-left), speedometer (bottom-right), prompts (bottom-centre), toasts, big result cards.
- Minimap rotates with the camera; objectives use a **diamond shape as well as colour**; police blips flash.
- Every action works on keyboard + mouse, gamepad and touch; dialogue choices can be made by
  number keys, D-pad, or tap. Settings: volume, mouse sensitivity, invert Y, graphics preset.

## 7. Technical notes
- Vite 6 + TypeScript (strict), Three.js r187, jolt-physics 1.1.2 (wasm-compat build).
- One instanced mesh for all ~300 buildings; windows are drawn in a world-space shader
  (lit at night per window). Street lights, trees, junctions and containers are instanced.
- The terrain mesh and Jolt heightfield share samples and triangle diagonals.
- Shadows follow the player and snap to texels; environment lighting is a PMREM of the sky,
  refreshed every 4 s.
- All audio is procedural WebAudio (engine, siren, horn, impacts, phone), with a soundscape bus
  (traffic, horns, crickets, dogs, rain, thunder) muffled indoors and in cars, and a sound bed per interior.
- Interiors: see docs/INTERIORS.md.

## 8. Roadmap
1. Boat (Jolt buoyancy) and the Gull Rock run; swimming polish.
2. Chapter 4 (end of Act I), with chapter select and replay. (Chapters 2 and 3 are done.)
3. Instanced / merged pedestrian rendering, LOD for distant buildings, worker-thread physics.
4. Police on foot, roadblocks, helicopters at 4-5 stars.
5. glTF art pass for the remaining procedural cars (sedan, hatchback, van, police): the coupe and
   all people are real glTF models already. Needs openly licensed, unbranded car models.
6. Music system (adaptive layers for chases), voice-over hooks.
7. Garage / car ownership, depot upgrades, more courier job types (fragile, timed, multi-drop).

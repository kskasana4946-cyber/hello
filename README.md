# Harbor Vale

An original open-world action game for the browser, built with **Three.js** and **Jolt Physics**.

You play **Mara Quinn**, a freelance courier in **Bhiwadi, Rajasthan**. A triple-rate rush job puts a
sealed case in her hands that nobody admits ordering, and pulls her into a smuggling ring.

The city is built from **real map data**: Bhiwadi's actual street network and land use from
OpenStreetMap, and about 7,000 building footprints traced from satellite imagery (Microsoft's open
building footprints). About 5,000 of those buildings use their real height as measured from satellite imagery
(Google Open Buildings 2.5D, 2023); the rest, mostly very small sheds, have estimated heights.

> Playable now: the open world, driving (traffic keeps left), on-foot movement with realistic animated
> people, police attention, HUD, phone, courier jobs, cheat codes, a graphics settings menu,
> **ten buildings you can walk into**, and **Chapter 1, “Wrong Package”**, **Chapter 2, “Night Shift”**
> and **Chapter 3, “Second Signature”**, start to finish.

### Real places

Story spots and courier stops sit in real Bhiwadi localities: **RIICO Industrial Area Phases I–III**
(the warehouse, freight yard and the Old Dye Works), **UIT** sectors (Mara's flat in Sector 9, the
Hanuman Mandir in Sector 3, the medical store in Sector 2), **Bhagat Singh Colony** (market and the
**Bhiwadi Bus Stand**), **Phool Bagh**, **Kamal Chowk**, **Alwar Bypass Road** and **NH-919**. **ESIC Hospital**
stands at its real OpenStreetMap position. The businesses and characters are fictional.

## Run it locally

You need [Node.js](https://nodejs.org) 18 or newer.

**Quickest:** double-click `play.bat` (Windows) or run `./play.sh` (macOS / Linux). It installs
the dependencies the first time and opens the game in your browser. Or by hand:

```bash
npm install
npm run dev        # open http://localhost:5173
```

Other commands:

```bash
npm run build      # type-check (tsc --noEmit) + production build into dist/
npm run preview    # serve the built game from dist/ (http://localhost:4173)
```

`dist/` is a static site: any static web server works (`npx serve dist`, or
`python3 -m http.server 8080 --directory dist` then open http://localhost:8080). Opening `dist/index.html`
straight from disk does **not** work, because browsers block WebAssembly and modules on `file://`.

### On an Android phone (Termux)

The zip includes the built game, so the phone only needs a tiny web server:

1. Install **Termux** from F-Droid or GitHub (the Play Store build is outdated), then open it.
2. Give it storage access and install Python and unzip (one time):
   ```sh
   termux-setup-storage
   pkg update -y && pkg install -y python unzip
   ```
3. Unzip the game into Termux's home folder and start it (it was saved to Download):
   ```sh
   cd ~ && unzip -o /sdcard/Download/harbor-vale.zip -d harbor-vale
   sh harbor-vale/play-termux.sh
   ```
4. Open **http://localhost:8080** in Chrome on the phone. Keep Termux running in the background;
   press Ctrl+C in Termux to stop. Next time only step 3's last line is needed.

On a phone, pick **Settings → Graphics → Low**. The game uses on-screen touch controls; a
Bluetooth keyboard or a gamepad also works.

Requires a browser with WebGL2 and WebAssembly (current Chrome, Edge, Firefox, Safari). On slower
machines or phones, pick **Settings → Graphics → Low or Medium**.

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
| Map: tap or click a place to set a waypoint, with turn-by-turn directions | M | | Tap the minimap |
| Mute | K | | |
| Cheat codes | ` (key left of 1) | | 📱 → Codes |
| First-person view | V | | |
| Physics debug view (colliders, contacts, telemetry) | F3 | | |

## Graphics settings

Settings → Graphics has presets (**Low, Medium, High, Ultra**) chosen automatically for your device,
plus individual controls: resolution scale, shadow quality, draw distance, anti-aliasing (off / FXAA /
SMAA / MSAA), **reflections** (sky only / low / high live city reflections), bloom, ambient occlusion,
colour grading, traffic and crowd density, an FPS limit and an FPS counter.

## Cheat codes

Press **`** during play, type a code, press Enter (or use the phone's **Codes** app on touch screens).

| Code | Effect |
| --- | --- |
| PAISAVASOOL | +$5,000 |
| CHAIBREAK | Full health and stamina |
| THANDARAHO | Clear wanted level |
| JUGAAD | Repair and right your car |
| SAWAARI / GAADIBULAO / SIRENWALI | Spawn a coupe / van / patrol car |
| BAARISH / AANDHI / SAAFMAUSAM | Rain / dust storm / clear skies |
| RAATKO / SUBAHHO | Jump to 22:00 / 07:00 |
| UDAAN | Moon jump (toggle) |
| KHALISADAK / BHEEDBHAAD | Empty streets / rush-hour crowds (toggle) |
| TOOFAN | Turbo engine (toggle) |

## What is in the slice

- **World:** a 4 km × 4 km slice of Bhiwadi with real roads (trunk roads with medians, main roads,
  residential lanes, service roads), the RIICO industrial area, towers, houses with rooftop water
  tanks, shop fronts with signboards, kerbs painted black and yellow, street lights, power lines,
  neem trees and ponds. The Aravalli foothills rise beyond the edge of the map.
- **Living streets:** about 2,000 shops line the main roads and market streets in rows, the way
  Bhiwadi's bazaars do: open fronts with goods on the shelves, a shopkeeper at the counter, rolled
  shutters, tarps and tin awnings, Hindi and English signboards, and lights that come on at dusk.
  Between them stand vegetable handcarts, parked scooters, stray cows, hoardings and rooftop water
  tanks. **Hundreds of people** walk the footpaths, stop at shop fronts, shop and chat in twos, and
  cross the road wherever they like. The nearest ~30 are full animated characters, and the rest are
  instanced figures dressed in the same clothes. Busy streets and evenings are crowded, while late
  nights are quiet.
- **Everyone looks different:** each person is generated with their own face (jaw, cheeks, nose,
  face length, brow, chin and eye spacing are reshaped per person), skin tone, build (thin to
  pot-bellied), head size, hair (short, side-parted, grey, balding, bun or plait) or headwear
  (Rajasthani safa, Gandhi topi, cap, dupatta over the head) and facial hair (moustache, beard,
  stubble). Men wear plain shirts and kurtas, and women wear salwar kameez.
- **Bhiwadi, not a generic town:** a hazy smog-tinted sky that fades the far buildings, dusty
  road edges and sand-blown footpaths with litter, faded black-and-yellow kerbs, half-finished brick
  top floors with steel rebar sticking out of the roof columns, painted wall adverts, garbage heaps,
  sand and gravel heaps and brick stacks at the roadside, and whitewashed factory compound walls
  with steel gates along the RIICO roads.
- **Indian traffic:** besides the physics cars, about 75 vehicles flow around you: scooters and
  motorcycles (many with a pillion rider sitting side-saddle), CNG autos and e-rickshaws full of
  passengers, hatchbacks, roadways buses, painted goods trucks and tractor-trolleys. Two-wheelers and
  autos weave past slower traffic, everyone brakes for people crossing and honks when blocked, and
  there are morning and evening rush hours. The ones near you are solid, so you can't drive through
  them.
- **Photographic look:**
  - Khronos *PBR Neutral* tone mapping instead of ACES, for camera-true colour and contrast.
  - A grade that mutes saturated paint the way a phone camera does, with a soft filmic curve,
    warm highlights and cool shadows, slight lens fringing at the edges and fine grain.
  - Street vehicles carry road dust over their lower bodies and wheels, sun-faded paint and grime,
    each a different amount. Their glass catches a Fresnel sheen of the hazy sky, and soft contact
    shadows ground them on the road.
  - Clothes come in real dyed-cloth tones rather than flat UI colours, the open ground is
    grey-beige Aravalli dust, and the daytime sky is hazier.
- **Detailed vehicle models:** within about 75 m every street vehicle switches to a detailed model
  (`src/ai/flowModels.ts`), built from bevelled side profiles with real wheel arches:
  - an Activa-style scooter and a Splendor-style motorcycle with spoked wheels;
  - a CNG auto with its canvas hood and an e-rickshaw with back-to-back benches;
  - a hatchback with a tinted glasshouse and alloys, and a roadways bus with a roof carrier and ladder;
  - a decorated goods truck with its crown, plank body and roped tarp, and a tractor with treaded tyres
    towing a loaded trolley.

  They have mirrors, indicators, white or yellow number plates and riders in helmets. Glass, chrome
  and rubber each get their own finish, and lamps glow at night. Further out, cheap block models
  take over.
- **Day/night and weather:** a 16-minute day, procedural sky with clouds and stars, sun and moon
  shadows, lit windows and street lamps at night, and clear / cloudy / rain / fog weather. In rain
  the roads and kerbs darken and puddles form that mirror the street lights and sky.
- **Physics (Jolt):** heightfield terrain built from the same samples as the visible mesh, wheeled
  vehicles (suspension, 4-wheel drive with a limited-slip differential, anti-roll bars), a
  `CharacterVirtual` for Mara (slopes, steps, coyote time, jump buffering), pedestrians that
  turn into rigid bodies when hit, traffic cones you can scatter, and solid trees, poles and buildings.
- **Systems:** ambient traffic and pedestrians, a five-star police attention system with pursuit AI
  on the road graph (A*), busted / down-and-out flows, courier side jobs, a phone (story, jobs,
  taxi, map, messages, save), and versioned local saves with checkpoints.
- **Interiors:** ten enterable rooms modelled on real places in and around Bhiwadi: Mara's 2BHK
  flat, a highway dhaba, the courier depot, the police station with the SHO's glass cabin and a
  lockup, a RIICO warehouse, a kirana store, a chai corner, a chemist, a photo studio and the Trade
  Centre lobby. Walk up to a door with a canopy and lamp and press **E**. Furniture is solid; chairs
  and parcels are rigid bodies you can shove and knock over. You can sleep (saves), eat, drink chai
  and buy first aid inside. See [`docs/INTERIORS.md`](docs/INTERIORS.md) for the research behind each room.
- **Sound:** a live soundscape: traffic hum and horns from the vehicles around you, a crowd murmur that swells in busy markets, crickets and dog barks at
  night, rain patter and thunder in storms, all muffled indoors or in a car, and a sound bed per room
  (fans, kitchen sizzle, office typing, warehouse clanks).
- **Story:** three playable chapters. Chapter 1, “Wrong Package”: a triple-rate rush job, a case nobody
  admits ordering and a phone call with three answers. Chapter 2, “Night Shift”: a night stakeout,
  tailing a van without being spotted, a confrontation at the warehouse and a midnight meeting at the
  highway dhaba where the gate clerk turns out to be an inspector. Chapter 3, “Second Signature”:
  Mara's case board, Juno's briefing at the depot, a sealed dispatch order from the Trade Centre with
  a councillor's signature on it, a timed run to the Old Dye Works, and a meeting with the inspector
  in the SHO's cabin at the police station. Every choice feeds the three
  endings (Protect, Cash out, Expose) and the chapter recaps.

See [`docs/GDD.md`](docs/GDD.md) for the design, campaign outline and roadmap.

## Project layout

```
src/
  core/        Game loop and orchestration, event bus, save system, math helpers
  physics/     Jolt setup, layers, queries
  world/       Bhiwadi layout, terrain, city builder, sky/weather/water, textures
  render/      Graphics settings and post-processing
  vehicles/    Jolt wheeled vehicle + procedural car models
  player/      CharacterVirtual controller, rigged glTF people with retargeted animation
  camera/      Third-person camera rig
  input/       Keyboard/mouse, gamepad and touch input
  ai/          Road graph, AI driver, traffic, police, pedestrians
  gameplay/    Wanted level, courier jobs
  story/       Mission runner, chapter scripts, campaign outline
  ui/          HUD, minimap, dialogue, phone, menus
  audio/       Procedural WebAudio
tests/qa/      Browser QA suites (Playwright): story chapters, flight, crashes, resilience
tools/bhiwadi/ Map data download (fetch.sh) and bake (bake.mjs) scripts
public/models/ Character models (glTF)
public/data/   The baked map (bhiwadi.json), downloaded at startup rather than bundled
```

### Rebuilding the map data

```bash
tools/bhiwadi/fetch.sh            # downloads OSM + footprints into tools/bhiwadi/raw/ (git-ignored)
node tools/bhiwadi/bake.mjs       # writes public/data/bhiwadi.json
```

## QA

With the dev server running:

```bash
npm run qa                 # plays Chapter 1 through the real input path and checks each system
QA_CHOICE=1 npm run qa     # take Silas Crane's deal instead (2 = depot, 3 = open the case)
npm run qa:ch2             # plays Chapter 2: stakeout, tailing the van, Teo, the police, the dhaba
npm run qa:ch3             # plays Chapter 3 through the real front doors of four interiors
npm run qa:flight          # the planes on the apron, boarding one, the take-off roll down the runway
npm run qa:crash           # vehicle masses, a car hitting a bike, a bike against a parked car, riders thrown
npm run qa:resilience      # WebGL context lost and restored, zero-size window, quitting from indoors
npm run qa:colliders       # no pole, post or wall in a road lane, and the road beside L-shaped or
                           # courtyard buildings is clear (cars stopping dead on "empty" road)
```

Playwright is a dev dependency, so `npm install` brings it; on a fresh machine also run
`npx playwright install chromium` once to download the browser. Screenshots go to `tests/qa/out/`.

## Credits

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the
  Open Database License (ODbL).
- Building footprints: [Microsoft Global ML Building Footprints](https://github.com/microsoft/GlobalMLBuildingFootprints) (ODbL).
- Building heights: [Google Open Buildings 2.5D Temporal](https://sites.research.google/gr/open-buildings/temporal/) 2023 layer (CC BY 4.0), sampled per footprint by `tools/bhiwadi/heights.py`.
- Character models: sample models from the three.js examples (Mixamo characters and a Ready Player Me
  avatar). Animations come from the Mixamo set and are retargeted at load time.
- Sports coupe: "Car Concept" (© 2024 Darmstadt Graphics Group GmbH, CC BY 4.0, based on a
  public-domain model by Unity Fan) and traffic cones: "Traffic Cone" (© 2024 hinndia, CC BY 4.0),
  both from the [Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets).
  See `public/models/CREDITS.txt`.
- Sound effects: generated with [remarkablegames/game-sounds](https://github.com/remarkablegames/game-sounds)
  (MIT, licence in `public/audio/`). Engine, siren, horn and ambience are synthesised live.

The story, characters, code and procedural art are original.

## Engine notes

- **Physics:** [Jolt Physics](https://github.com/jrouwe/JoltPhysics) (WebAssembly) on a fixed 1/60 s
  step through an accumulator (at most 4 steps a frame), with car transforms and the chase camera
  interpolated between steps, so handling and crashes are identical at 30, 60 or 144 fps. Wheeled
  vehicles with suspension, differentials and anti-roll bars, a character controller, ragdolls,
  loose props (cones), and static colliders for buildings, poles and every tree trunk (trunks are
  grouped into one static compound body per 200 m cell to keep the broad phase small). A building
  that fills its bounding box gets a box; an L-, U- or courtyard-shaped one gets its real outline,
  split into convex pieces (one compound body), so the street beside it is not a hidden wall.
- **Rendering:** three.js with PBR materials and **live reflections**: a cube-map probe over the
  player renders the real city one face per frame (every few frames on Low), is pre-filtered with
  PMREM and becomes the scene environment, so car paint, window glass, puddles and water reflect the
  buildings, trees, traffic and street lights actually around them. Soft shadows, car contact shadows, and an EffectComposer chain (GTAO, bloom, colour grade, FXAA / SMAA /
  MSAA). Pooled GPU particles for sparks, tyre smoke, dust and engine smoke.
- **Surfaces:** all textures are drawn procedurally at load time (no binary art). Roads carry
  aggregate, tyre-polished wheel paths, oil drips, tar-sealed cracks, repair patches and worn paint;
  the ground mixes the soil texture at three scales with noise-driven dry-grass and scrub patches,
  and darkens and turns glossy in rain; building walls get derivative bump relief; shop doors have
  painted corrugated-tin awnings; and signs auto-fit their text. Heavy instanced meshes are split
  into 400 m cells so the camera only draws the cells it can see.
- **Interiors:** each room is a sealed box 60 m under its own building, built the first time you
  enter. Inside, the sun becomes the ceiling light, fog and rain switch off, the camera moves in, and
  loose objects are Jolt dynamic bodies that Mara pushes with an impulse from her walking speed.
- **Audio:** WebAudio. Positional samples through `THREE.AudioListener` / `THREE.PositionalAudio`
  (impact volume and pitch scale with the hit), plus a synthesised engine whose pitch follows RPM.

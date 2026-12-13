import * as THREE from 'three';
import { PoliceForce } from '../ai/Police';
import { Pedestrians } from '../ai/Pedestrians';
import { StreetTraffic } from '../ai/StreetTraffic';
import { RoadGraph } from '../ai/RoadGraph';
import { ALL_KINDS, KindPicker, VehicleManager, type ManagedCar, type ManagedRoadCar } from '../ai/Traffic';
import { Driver } from '../ai/Driver';
import { AudioEngine } from '../audio/AudioEngine';
import { CameraRig } from '../camera/CameraRig';
import { CourierJobs } from '../gameplay/CourierJobs';
import { Crashes } from '../gameplay/Crashes';
import { PhysicsDebug } from '../debug/PhysicsDebug';
import { Wanted } from '../gameplay/Wanted';
import { Input } from '../input/Input';
import { TouchControls } from '../input/TouchControls';
import { Physics } from '../physics/Physics';
import { Player } from '../player/Player';
import { Humanoid, type HumanoidLook } from '../player/Humanoid';
import { randomPersona } from '../player/Persona';
import { CROWD, crowdReady, crowdSettled, eachTemplate, loadHumanAssets, type CrowdId } from '../player/HumanAssets';
import { stolesOf } from '../player/Cloth';
import { loadCarModels } from '../vehicles/GltfCar';
import { loadFacadeKit } from '../world/FacadeKit';
import { loadHeroBuildings } from '../world/HeroBuildings';
import { loadPlaceAssets } from '../world/Places';
import { loadLitterKit } from '../world/Litter';
import { loadRealLandmarks } from '../world/RealLandmarks';
import { loadPBR } from '../world/pbr';
import { chapter1Spots } from '../story/chapters/chapter01';
import { chapter2Spots } from '../story/chapters/chapter02';
import { chapter3Spots } from '../story/chapters/chapter03';
import { CHEATS, CheatListener, type CheatFlag, type CheatHost } from '../gameplay/Cheats';
import { FrameGovernor, Graphics, clutterPixels, degraded, detectPreset, presetSettings } from '../render/Graphics';
import { Particles } from '../render/Particles';
import { StreetProps, type PropKnock } from '../world/Props';
import { CAMPAIGN, ENDINGS } from '../story/Campaign';
import { MissionRunner, type RunnerUI } from '../story/MissionRunner';
import type { CheckpointSpawn, Line, StoryHost } from '../story/types';
import { Dialogue } from '../ui/Dialogue';
import { HUD } from '../ui/HUD';
import { Menus, type Settings } from '../ui/Menus';
import { Phone, type PhoneHost } from '../ui/Phone';
import { BigMap } from '../ui/BigMap';
import { Navigator } from '../ai/Navigator';
import { CAR_SPECS, Car, RIDER_THROW_DV, type CarKind } from '../vehicles/Car';
import type { Vehicle } from '../vehicles/Vehicle';
import { addCoveredCars } from '../world/CoveredCars';
import { Plane } from '../vehicles/Plane';
import { PLANE_LIVERIES } from '../vehicles/PlaneModel';
import { PLANE_STANDS, STAND_HEADING, stripPoint } from '../world/AirstripLayout';
import { buildCity, worldUniforms, type CityHandles } from '../world/CityBuilder';
import { LOCATIONS, PLAYER_START, SEA_LEVEL, insideBuilding, isWater, loadCityData, locPoint, onRoad, terrainHeight } from '../world/CityLayout';
import { Environment } from '../world/Environment';
import { Markers } from '../world/Markers';
import { INTERIORS, INTERIOR_FLOOR_Y, Interiors, doorStep, interiorPoint, type InteriorDef, type Interactable } from '../world/Interiors';
import { buildTerrain } from '../world/Terrain';
import { cullInstanceCells, restoreCellVisibility, saveCellVisibility } from '../world/chunkInstances';
import { freezeSceneRoot, freezeStatic } from '../world/freezeStatic';
import { EventBus } from './EventBus';
import { clamp, formatMoney } from './math';
import { SaveSystem, newSave, type SaveData } from './SaveSystem';

type GameState = 'title' | 'playing' | 'paused' | 'complete';

/**
 * Bump to reset graphics the game chose by itself (not the player) back to the device default.
 * Rev 2: older builds permanently lowered the preset after a few slow seconds; that is undone.
 */
const TUNE_REV = 2;

function loadSettings(): Settings {
  const defaults: Settings = { volume: 0.8, invertY: false, sensitivity: 1, graphics: presetSettings(detectPreset()) };
  const raw = SaveSystem.loadSettings<Partial<Settings>>({});
  const s: Settings = { ...defaults, ...raw, graphics: defaults.graphics };
  const g = raw.graphics;
  if (!g || typeof g !== 'object') {
    // Migrate the old two-level quality switch.
    s.graphics = presetSettings(raw.quality === 'low' ? 'low' : raw.quality === 'high' ? 'high' : detectPreset());
  } else {
    const named = g.preset && g.preset !== 'custom' ? g.preset : detectPreset();
    s.graphics = { ...presetSettings(named), ...g };
    if (!raw.graphicsByPlayer && (raw.tuneRev ?? 0) < TUNE_REV) {
      // Chosen by an older build's auto-tuning, not by the player: back to the full preset.
      s.graphics = presetSettings(detectPreset(), g);
    }
  }
  s.tuneRev = TUNE_REV;
  delete s.quality;
  return s;
}

/**
 * Owns every system and runs the frame loop. Also implements the narrow interfaces that story
 * scripts (StoryHost), the mission runner (RunnerUI) and the phone (PhoneHost) are allowed to use.
 */
/** Physics runs at a fixed 60 Hz. */
const PHYSICS_STEP = 1 / 60;

export class Game implements StoryHost {
  readonly events = new EventBus();
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 2200);
  readonly renderer: THREE.WebGLRenderer;
  readonly input: Input;
  readonly touch: TouchControls;
  readonly rig: CameraRig;
  readonly particles: Particles;
  readonly props: StreetProps;
  private knocks: PropKnock[] = [];
  readonly env: Environment;
  readonly player: Player;
  /** Cheat spawns cycle through every vehicle kind, never the same twice in a row. */
  private spawnDeck = new KindPicker(ALL_KINDS.map((k) => [k, 1] as [CarKind, number]));
  private probeHidden: THREE.Object3D[] = [];
  private physAcc = 0;
  private streetAudioTimer = 0;
  readonly vehicles: VehicleManager;
  readonly police: PoliceForce;
  readonly peds: Pedestrians;
  readonly flow: StreetTraffic;
  /** Vehicle-on-vehicle crashes beyond what the solver does (street traffic swapped in, launches, riders thrown). */
  readonly crashes: Crashes;
  /** The physics debug view (F3): collision shapes, contacts and telemetry. */
  readonly physicsDebug: PhysicsDebug;
  readonly wanted: Wanted;
  readonly audio = new AudioEngine();
  readonly hud: HUD;
  readonly dialogue: Dialogue;
  readonly phone: Phone;
  readonly bigMap: BigMap;
  private nav!: Navigator;
  /** The player's own map waypoint (cleared on arrival). */
  waypoint: { x: number; z: number } | null = null;
  readonly menus: Menus;
  readonly markers: Markers;
  readonly interiors: Interiors;
  readonly runner: MissionRunner;
  readonly jobs = new CourierJobs();
  private city: CityHandles;

  state: GameState = 'title';
  save: SaveData = newSave();
  settings: Settings;
  readonly graphics: Graphics;
  private cheats: CheatListener;
  readonly cheatFlags: Record<CheatFlag, boolean> = { moonJump: false, emptyStreets: false, rushHour: false, turbo: false };
  /** Car the player is driving, if any. */
  driving: ManagedCar | null = null;
  private storyCars = new Map<string, ManagedRoadCar>();
  private carMarkerTag: string | null = null;
  private objectivePos: { x: number; z: number } | null = null;
  /** The story's marker as given (it may be inside a building). */
  private objectiveRaw: { x: number; z: number; inside?: string } | null = null;
  private fading = false;
  private titleAngle = 0;
  private lastTime = performance.now();
  /** Keeps the frame rate at 30+ by trading detail (see FrameGovernor). */
  private governor = new FrameGovernor();
  private governorToasted = false;
  /** Test runs (?qa) keep the exact settings they ask for. */
  private readonly qa = new URLSearchParams(location.search).has('qa') && !new URLSearchParams(location.search).has('adaptive');
  private expectingUnlock = false;
  private headlight: THREE.SpotLight;
  private hornOn = false;
  private sessionTime = 0;
  private lastPos = new THREE.Vector3();
  private carSinkTimer = 0;
  private frameCount = 0;
  private fpsAccum = 0;
  fps = 0;
  simMs = 0;
  renderMs = 0;
  /** Whole-frame render counts (reflection probe, shadow maps, scene and post passes). */
  frameCalls = 0;
  frameTriangles = 0;
  /**
   * First-run graphics tuning: when the player has never chosen graphics settings, measure the
   * real frame rate once play starts and step the preset down (or once up) to hold ~45+ fps.
   */

  // StoryHost data.
  get flags() {
    return this.save.flags;
  }
  get alignment() {
    return this.save.alignment;
  }

  static async create(canvas: HTMLCanvasElement, uiRoot: HTMLElement, progress: (msg: string, f: number) => void) {
    // The map (public/data/bhiwadi.json) downloads while the physics engine starts. Nothing
    // reads it until it is in: the city, the story spots and the start point all come from it.
    let physicsUp = false;
    const city = loadCityData((f) => { if (physicsUp) progress('Loading the map of Bhiwadi…', 0.15 + f * 0.05); });
    city.catch(() => {}); // a failure is thrown where it is awaited, below
    progress('Starting physics engine…', 0.1);
    const physics = await Physics.create();
    physicsUp = true;
    progress('Loading the map of Bhiwadi…', 0.15);
    await city;
    progress('Loading people…', 0.2);
    await loadHumanAssets((f) => progress('Loading people…', 0.2 + f * 0.1));
    progress('Loading vehicles…', 0.3);
    await loadCarModels((f) => progress('Loading vehicles…', 0.3 + f * 0.05));
    await loadPBR((f) => progress('Loading materials…', 0.35 + f * 0.05));
    await Promise.all([loadFacadeKit(), loadHeroBuildings(), loadPlaceAssets(), loadLitterKit(), loadRealLandmarks()]);
    progress('Building the city…', 0.35);
    await new Promise((r) => setTimeout(r, 0));
    const game = new Game(canvas, uiRoot, physics, progress);
    await game.extraModels; // so their shaders compile with the rest, below
    progress('Preparing shaders…', 0.95);
    await game.warmUp();
    progress('Ready', 1);
    return game;
  }

  /**
   * Compile the shaders the city needs while the loading screen is still up (in parallel, where
   * the browser can), instead of stalling the first frames that show each material. People
   * stream in later: each look is compiled against the city's lights as soon as it is ready.
   */
  private async warmUp() {
    const r = this.renderer;
    // Without the parallel-compile extension, compileAsync is the plain compile plus a log line.
    const parallel = r.extensions.has('KHR_parallel_shader_compile');
    // three builds one program for drawing straight to the screen (tone mapped, sRGB) and another
    // for drawing into a buffer (linear light): the post-processing chain renders the scene into
    // a buffer, and so does the reflection probe. Compile the kinds these settings will use.
    const s = this.graphics.settings;
    const chain = Graphics.needsComposer(s);
    const targets: (THREE.WebGLRenderTarget | null)[] = [];
    if (chain || s.reflections > 0) targets.push(new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
    if (!chain) targets.push(null);
    const compile = (obj: THREE.Object3D, target?: THREE.Scene): Promise<unknown> => {
      const prev = r.getRenderTarget();
      const jobs: Promise<unknown>[] = [];
      for (const t of targets) {
        r.setRenderTarget(t);
        try {
          if (parallel) jobs.push(r.compileAsync(obj, this.camera, target).catch(() => undefined));
          else r.compile(obj, this.camera, target);
        } catch {
          /* a shader that fails here fails (and is reported) at its first draw anyway */
        }
      }
      r.setRenderTarget(prev);
      return Promise.all(jobs);
    };
    eachTemplate((model) => void compile(model, this.scene));
    // Let the "Preparing shaders" line paint before a blocking compile starts.
    await new Promise((res) => {
      requestAnimationFrame(() => setTimeout(res, 0));
      setTimeout(res, 100); // a hidden tab gets no animation frames
    });
    await Promise.race([compile(this.scene), new Promise((res) => setTimeout(res, 15000))]);
  }

  private constructor(canvas: HTMLCanvasElement, private readonly uiRoot: HTMLElement, readonly physics: Physics, progress: (msg: string, f: number) => void) {
    this.settings = loadSettings();
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.settings.graphics.antialias === 'msaa', powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Khronos PBR Neutral: true-to-life hue and contrast, like a camera, without ACES's neon push.
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // Count draw calls over the whole frame, not just the last post-processing pass.
    this.renderer.info.autoReset = false;
    // Tune on first run, and once again after an update that made the game heavier (the saved
    // preset may have been fine before the crowd and cloth got more detailed).

    buildTerrain(this.scene, physics);
    progress('Paving roads and raising towers…', 0.55);
    this.city = buildCity(this.scene, physics);
    // Everything in the scene so far is the world that never moves (ground, roads, buildings,
    // street clutter): bake its transforms once instead of every frame.
    for (const o of this.scene.children) freezeStatic(o);
    this.env = new Environment(this.scene, this.renderer, this.city);
    // A reflection face is 64-128 px wide over 90 degrees: clutter that would be under a pixel
    // there stays out of it (and is put back for the main view straight after).
    this.env.beforeProbe = (eye, faceSize, far) => {
      saveCellVisibility();
      // Reflections are a 128-pixel blur: trees and big things only, no street clutter.
      cullInstanceCells(eye, far, faceSize, 1, 2.5);
    };
    this.env.afterProbe = restoreCellVisibility;
    this.graphics = new Graphics(this.renderer, this.scene, this.camera, {
      setShadows: (size) => this.env.setShadowSize(size),
      setDrawDistance: (m) => {
        this.camera.far = m + 200;
        this.camera.updateProjectionMatrix();
        this.env.maxFogFar = m;
      },
      setDensity: () => {
        if (this.vehicles && this.peds) this.applyDensity();
      },
    }, this.settings.graphics);
    this.graphics.apply(this.settings.graphics);
    physics.system.OptimizeBroadPhase();
    progress('Waking up the city…', 0.8);

    this.input = new Input(canvas);
    this.input.mouseSensitivity = 0.0022 * this.settings.sensitivity;
    this.input.invertY = this.settings.invertY;
    this.touch = new TouchControls(this.input, uiRoot);
    this.rig = new CameraRig(this.camera, physics);
    this.audio.attach(this.camera, this.scene);
    this.particles = new Particles(this.scene);
    this.props = new StreetProps(this.scene, physics);
    this.extraModels = addCoveredCars(this.scene, physics);
    this.particles.resize(window.innerHeight * Math.min(window.devicePixelRatio || 1, 2), this.camera.fov);
    this.markers = new Markers(this.scene);
    this.interiors = new Interiors(this.scene, physics);

    const start = new THREE.Vector3(PLAYER_START.x, terrainHeight(PLAYER_START.x, PLAYER_START.z) + 0.1, PLAYER_START.z);
    this.player = new Player(physics, this.scene, start);
    this.player.visible = false;
    const roadGraph = new RoadGraph();
    this.vehicles = new VehicleManager(physics, this.scene, roadGraph);
    this.nav = new Navigator(roadGraph);
    this.police = new PoliceForce(this.vehicles, physics);
    this.peds = new Pedestrians(physics, this.scene);
    this.flow = new StreetTraffic(physics, this.scene, worldUniforms.uNight);
    this.crashes = new Crashes(physics, this.vehicles, this.flow, this.peds);
    this.physicsDebug = new PhysicsDebug(physics, this.scene, uiRoot);
    this.flow.setStreet(this.city.street);
    this.peds.setStreet(this.city.street);
    this.wanted = new Wanted(this.events);

    this.hud = new HUD(uiRoot);
    this.applyGraphics();
    this.hud.setFpsVisible(this.settings.graphics.showFps);
    this.dialogue = new Dialogue(uiRoot);
    this.dialogue.onSound = (k) => (k === 'choose' ? this.audio.confirm() : this.audio.ui());
    this.cheats = new CheatListener(this.cheatHost(), uiRoot);
    this.cheats.enabled = () => this.state === 'playing' && !this.menus.open && !this.phone.open && !this.bigMap.open && !this.dialogue.active;
    this.phone = new Phone(uiRoot, this.phoneHost());
    this.phone.onSound = () => this.audio.ui();
    this.phone.onClose = () => this.updatePointerPolicy();
    this.bigMap = new BigMap(uiRoot, {
      image: () => this.hud.minimap.base,
      info: () => {
        const p = this.playerPos();
        const car = this.driving?.car;
        return {
          x: p.x, z: p.z, heading: car ? car.heading : this.player.facing,
          objective: this.currentTarget(), waypoint: this.waypoint,
          route: this.nav.route, remaining: this.nav.step?.remaining ?? null,
        };
      },
      places: () => Object.values(LOCATIONS).filter((l) => l.name).map((l) => ({ name: l.name, x: l.x, z: l.z })),
      setWaypoint: (p) => {
        this.waypoint = p ? { x: p.x, z: p.z } : null;
        this.audio.ui();
      },
    });
    this.bigMap.onClose = () => this.updatePointerPolicy();
    this.hud.onMapTap = () => this.openMap();
    this.menus = new Menus(uiRoot);
    this.menus.onSound = () => this.audio.ui();
    this.runner = new MissionRunner(this, this.runnerUI());

    this.headlight = new THREE.SpotLight(0xfff1d0, 0, 70, 0.55, 0.6, 1.2);
    this.headlight.castShadow = false;
    this.scene.add(this.headlight, this.headlight.target);

    freezeSceneRoot(this.scene);

    this.wireEvents();
    // The GPU can take the WebGL context away at any moment (a driver reset, a phone reclaiming
    // memory, too many tabs). Without these handlers the canvas froze for good on a black frame.
    canvas.addEventListener('webglcontextlost', (e) => this.onContextLost(e), false);
    canvas.addEventListener('webglcontextrestored', () => this.onContextRestored(), false);
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && this.state === 'playing' && !this.expectingUnlock && !this.phone.open && !this.bigMap.open && !this.cheats.open && !this.dialogueNeedsPointer()) {
        this.pause();
      }
      this.expectingUnlock = false;
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.pause();
    });
    this.resize();
    this.showTitle();
  }

  // ------------------------------------------------------------------------------------------
  // Setup helpers
  // ------------------------------------------------------------------------------------------

  private resize() {
    // A minimised window can report 0 x 0: an aspect of Infinity or NaN would poison the camera.
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    this.graphics.resize();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.particles?.resize(h * Math.min(window.devicePixelRatio || 1, 2) * this.settings.graphics.resolution, this.camera.fov);
  }

  /** True while the WebGL context is gone: the frame loop neither simulates nor draws. */
  private contextLost = false;
  private contextNotice: HTMLElement | null = null;

  private onContextLost(e: Event) {
    // Without preventDefault the browser never tries to give the context back.
    e.preventDefault();
    if (this.contextLost) return;
    this.contextLost = true;
    this.audio.suspend(true);
    if (this.state === 'playing') {
      // Let go of the mouse so the notice's button can be clicked.
      this.expectingUnlock = true;
      this.input.releasePointer();
    }
    const n = document.createElement('div');
    n.className = 'ctx-lost';
    n.innerHTML = '<div class="ctx-card"><h2>Graphics paused</h2><p>The browser reset the graphics driver. The game is frozen and will pick up where it stopped as soon as the graphics come back.</p><p class="ctx-sub">Nothing happening? Reload the game.</p><div class="ctx-buttons"></div></div>';
    const buttons = n.querySelector('.ctx-buttons')!;
    const add = (label: string, run: () => void) => {
      const b = document.createElement('button');
      b.className = 'menu-item';
      b.textContent = label;
      b.addEventListener('click', run);
      buttons.appendChild(b);
    };
    if (this.state === 'playing' || this.state === 'paused') add('Save and reload', () => { this.writeSave(false); location.reload(); });
    add('Reload', () => location.reload());
    this.uiRoot.appendChild(n);
    this.contextNotice = n;
  }

  private onContextRestored() {
    if (!this.contextLost) return;
    this.contextLost = false;
    // three rebuilds its own state on demand; the post-processing targets, the reflection probe
    // and the sky's environment map belong to the dead context and are made again.
    this.graphics.restore();
    this.env.restoreContext();
    this.resize();
    this.contextNotice?.remove();
    this.contextNotice = null;
    // Every shader recompiles on first use: don't let the frame-rate governor judge those frames.
    this.governor.settle(4);
    this.lastTime = performance.now();
    if (this.state !== 'paused') this.audio.suspend(false);
    if (this.state === 'playing') this.hud.toast('Graphics restored. Click the game view to take the mouse again.', 'good');
  }

  private wireEvents() {
    this.events.on('toast', (t) => this.hud.toast(t.text, t.kind));
    this.events.on('wantedChanged', (w) => {
      if (w.stars > w.previous) {
        this.audio.wantedUp();
        if (w.previous === 0) this.hud.setHint('Police are after you. Break line of sight and hide until the stars fade.', 6);
      }
    });
  }

  private dialogueNeedsPointer() {
    return this.dialogue.blocking;
  }

  /** Release the mouse whenever a UI wants clicks; recapture is on the next canvas click. */
  private updatePointerPolicy() {
    const uiOpen = this.menus.open || this.phone.open || this.bigMap?.open || this.state !== 'playing';
    this.input.allowPointerLock = !uiOpen;
    if (uiOpen && document.pointerLockElement) {
      this.expectingUnlock = true;
      this.input.releasePointer();
    }
  }

  groundY(x: number, z: number) {
    const hit = this.physics.raycast(new THREE.Vector3(x, 120, z), new THREE.Vector3(0, -1, 0), 200, true);
    return hit ? hit.point.y : terrainHeight(x, z);
  }

  // ------------------------------------------------------------------------------------------
  // Menus and flow
  // ------------------------------------------------------------------------------------------

  private showTitle() {
    this.state = 'title';
    this.hud.setVisible(false);
    this.touch.setContext(false, 'foot');
    this.rig.mode = 'cinematic';
    this.updatePointerPolicy();
    const existing = SaveSystem.load();
    this.menus.showTitle({
      canContinue: !!existing,
      onNew: () => this.newGame(),
      onContinue: () => existing && this.loadGame(existing),
      settings: this.settings,
      onSettings: (s) => this.applySettings(s, true),
    });
  }

  private applySettings(s: Settings, byPlayer = false) {
    this.settings = { ...s, graphics: { ...s.graphics } };
    // The player's own choice stands: no more automatic changes.
    if (byPlayer) { this.settings.tuneRev = TUNE_REV; this.settings.graphicsByPlayer = true; }
    this.governor.reset();
    SaveSystem.writeSettings(this.settings);
    this.audio.setVolume(s.volume);
    this.input.mouseSensitivity = 0.0022 * s.sensitivity;
    this.input.invertY = s.invertY;
    this.applyGraphics();
    this.hud.setFpsVisible(this.settings.graphics.showFps);
    const preset = this.settings.graphics.preset;
    this.particles.density = preset === 'low' ? 0.45 : preset === 'medium' ? 0.75 : 1;
    this.resize();
  }

  /** The player's graphics settings, minus whatever the frame-rate governor has had to give up. */
  private applyGraphics() {
    const base = this.settings.graphics;
    const eff = base.adaptive !== false && !this.qa ? degraded(base, this.governor.level) : base;
    this.graphics.apply(eff);
    this.env.setReflections(eff.reflections ?? 2);
  }

  /** Called with each frame's real duration while playing. */
  private govern(raw: number) {
    if (this.qa || this.settings.graphics.adaptive === false) return;
    if (this.state !== 'playing' || document.hidden || this.menus.open || this.phone.open || this.bigMap.open) { this.governor.settle(1); return; }
    const before = this.governor.level;
    const level = this.governor.tick(raw, this.settings.graphics.fpsCap);
    if (level === null) return;
    this.applyGraphics();
    this.resize();
    if (level > before && !this.governorToasted) {
      this.governorToasted = true;
      this.toast('Lowering detail to keep 30+ fps (Settings → Graphics to change)', 'info');
    }
  }

  private beginPlay() {
    this.governor.settle(4);
    this.audio.init();
    this.audio.setVolume(this.settings.volume);
    this.menus.hide();
    this.state = 'playing';
    this.hud.setVisible(true);
    this.rig.mode = 'foot';
    this.player.visible = true;
    this.updatePointerPolicy();
    if (this.input.lastDevice !== 'touch') this.hud.toast('Click the game view to control the camera with the mouse', 'info');
  }

  /** The club's planes, parked on their stands (spawned once per world). */
  private ensurePlanes() {
    if (this.vehicles.planes().length) return;
    PLANE_STANDS.forEach((st, i) => {
      const p = stripPoint(st.along, st.across);
      const pos = new THREE.Vector3(p.x, this.groundY(p.x, p.z) + 1.27, p.z);
      this.vehicles.spawnPlane(PLANE_LIVERIES[i % PLANE_LIVERIES.length], pos, STAND_HEADING);
    });
  }

  /** Flight controls: the throttle lever moves with W and S, the stick and rudder fly the aircraft. */
  private flyPlane(pl: Plane, input: Input, dt: number, locked: boolean) {
    if (locked || pl.dead) {
      pl.pitchIn = pl.rollIn = pl.yawIn = 0;
      pl.brake = 1;
      pl.handbrake = 1;
      pl.steer = 0;
      if (pl.dead && this.driving) this.exitVehicle(true);
      return;
    }
    pl.throttle = clamp(pl.throttle + ((input.throttle ? 1 : 0) - (input.brake ? 1 : 0)) * 0.55 * dt, 0, 1);
    pl.pitchIn = input.flightPitch;
    pl.rollIn = input.flightRoll;
    pl.yawIn = input.flightYaw;
    pl.steer = 0;
    // On the ground, S with the lever at idle brakes the wheels.
    pl.brake = pl.onGround && input.brake && pl.throttle <= 0.001 ? 1 : 0;
    pl.handbrake = input.isDown('handbrake') ? 1 : 0;
    if (input.pressed('interact')) this.exitVehicle();
  }

  private resetWorld() {
    if (this.driving) this.exitVehicle(true);
    // Out of any room first. Quitting, loading a save or starting over from inside a building
    // used to carry the room into the next session: its lighting on the title screen, the indoor
    // camera, Mara's indoor flag and the room's ambience. She steps out onto the doorstep (the new
    // session moves her on from there) and every indoor setting is put back to the street's.
    if (this.interiors.current) {
      const s = doorStep(this.interiors.current);
      this.player.teleport(new THREE.Vector3(s.x, this.groundY(s.x, s.z) + 0.1, s.z), s.heading);
    }
    this.interiors.reset();
    this.updateIndoor(true);
    this.police.despawnAll();
    for (const m of [...this.vehicles.cars]) this.vehicles.remove(m);
    this.storyCars.clear();
    this.markers.clearNpcs();
    this.markers.hide();
    this.wanted.clear();
    this.jobs.cancel();
    this.runner.stop();
    this.player.health = 100;
    this.player.stamina = 100;
    this.player.carrying = false;
    this.ensurePlanes();
    this.ensureBikes();
  }

  /** A motorcycle and a scooter on the depot forecourt, behind where Mara starts. */
  private ensureBikes() {
    const d = LOCATIONS.depot;
    (['bike', 'scooter'] as const).forEach((kind, i) => {
      // Inside the boundary wall (along -11), clear of it and of where Mara starts (along -7).
      const p = locPoint(d, -8.8 - i * 1.2, 1.2);
      if (insideBuilding(p.x, p.z, 1)) return;
      const m = this.vehicles.spawn(kind, new THREE.Vector3(p.x, this.groundY(p.x, p.z) + 1, p.z), d.heading + Math.PI / 2, 'parked');
      m.car.occupied = false;
    });
  }

  newGame() {
    this.resetWorld();
    this.save = newSave();
    this.env.setHour(this.save.hour);
    this.env.setWeather('clear');
    const p = this.save.player;
    this.player.teleport(new THREE.Vector3(p.x, this.groundY(p.x, p.z) + 0.1, p.z), p.heading);
    this.rig.snapBehind(p.heading);
    this.beginPlay();
    this.startChapter(1, null);
  }

  loadGame(data: SaveData) {
    this.resetWorld();
    this.save = data;
    this.env.setHour(data.hour);
    const p = data.player;
    this.player.teleport(new THREE.Vector3(p.x, this.groundY(p.x, p.z) + 0.2, p.z), p.heading);
    this.rig.snapBehind(p.heading);
    this.beginPlay();
    if (!data.completed.includes(data.chapter)) this.startChapter(data.chapter, data.checkpoint);
    else {
      // Finished the saved chapter: pick up the next playable one, if there is one.
      const next = CAMPAIGN.find((c) => c.playable && !data.completed.includes(c.number));
      if (next) this.startChapter(next.number, null);
      else this.enterFreeRoam();
    }
    this.hud.toast('Save loaded', 'good');
  }

  private startChapter(n: number, checkpoint: number[] | null) {
    const outline = CAMPAIGN.find((c) => c.number === n);
    if (!outline?.playable) {
      this.enterFreeRoam();
      return;
    }
    this.save.chapter = n;
    this.hud.setChapter(`Chapter ${n} · ${outline.title}`);
    this.runner.start(outline.playable, checkpoint);
  }

  private enterFreeRoam() {
    this.hud.setChapter('Free roam');
    this.hud.setObjective(null);
    this.hud.setHint(null);
    this.ensureCar('courier', 'courier', LOCATIONS.depotCar.x, LOCATIONS.depotCar.z, LOCATIONS.depotCar.heading!);
  }

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.audio.suspend(true);
    this.updatePointerPolicy();
    this.menus.showPause({
      onResume: () => this.resume(),
      onSave: () => { this.writeSave(true); this.resume(); },
      onQuit: () => { this.audio.suspend(false); this.resetWorld(); this.showTitle(); },
      settings: this.settings,
      onSettings: (s) => this.applySettings(s, true),
      cheats: { list: CHEATS, run: (code) => this.cheats.run(code) },
    });
  }

  resume() {
    this.menus.hide();
    this.state = 'playing';
    this.audio.suspend(false);
    this.updatePointerPolicy();
  }

  writeSave(manual = false) {
    const s = this.save;
    s.cash = Math.round(s.cash);
    s.hour = this.env.hour;
    const pos = this.driving ? this.driving.car.position : this.player.position;
    s.player = { x: pos.x, y: pos.y, z: pos.z, heading: this.driving ? this.driving.car.heading : this.player.facing };
    s.checkpoint = this.runner.active ? this.runner.checkpointPath : null;
    const ok = SaveSystem.write(s);
    if (manual) this.hud.toast(ok ? 'Game saved' : 'Could not save (storage unavailable)', ok ? 'good' : 'warn');
    return ok;
  }

  // ------------------------------------------------------------------------------------------
  // Vehicles
  // ------------------------------------------------------------------------------------------

  /** Closest car whose body outline is within `maxDist` metres of the player. */
  private nearestEnterableCar(maxDist: number): ManagedCar | null {
    let best: ManagedCar | null = null, bd = maxDist;
    const p = this.player.position;
    for (const m of this.vehicles.cars) {
      const car = m.car;
      if (car.removed || Math.abs(car.position.y - p.y) > 2.5 || Math.abs(car.speed) > 3) continue;
      const rx = p.x - car.position.x, rz = p.z - car.position.z;
      const lz = rx * car.forward.x + rz * car.forward.z;
      const lx = rx * car.forward.z - rz * car.forward.x;
      const s = car.spec.shape;
      const d = Math.hypot(Math.max(Math.abs(lx) - s.halfWidth, 0), Math.max(Math.abs(lz) - s.halfLength, 0));
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    return best;
  }

  private enterVehicle(m: ManagedCar) {
    const car = m.car;
    const witnesses = this.peds.peds.some((p) => p.state === 'walk' && p.position.distanceTo(car.position) < 35) ||
      this.police.units.some((u) => u.car.position.distanceTo(car.position) < 80);
    if (m.role === 'police') this.wanted.add(60, 'Stealing a police cruiser');
    else if ((m.role === 'traffic' || m.role === 'wreck') && witnesses) this.wanted.add(15, 'Car theft witnessed');
    else if (m.role === 'traffic') this.hud.toast('Nobody saw that.', 'info');
    // A two-wheeler lying where it fell is picked up first.
    if (car instanceof Car && car.twoWheeler && (car.tumbling || car.upY < 0.8)) car.reset();
    if (m.driver) m.driver = null;
    // The previous non-story car the player left behind may now be cleaned up.
    for (const other of this.vehicles.cars) if (other.role === 'player' && other !== m && !this.isStoryCar(other) && !(other.car instanceof Plane)) other.role = 'traffic';
    // A stolen cruiser stops being a police unit (otherwise it would chase / arrest its own driver).
    const plane = car instanceof Plane;
    m.role = plane || this.isStoryCar(m) ? 'parked' : 'player';
    car.sirenOn = false;
    car.occupied = true;
    car.isPlayerCar = true;
    if (car instanceof Plane) car.setEngine(true);
    this.driving = m;
    this.player.visible = false;
    this.player.park();
    this.rig.mode = 'vehicle';
    this.rig.snapBehind(car.heading);
    if (!(car instanceof Car && car.twoWheeler)) this.audio.door();
    this.events.emit('vehicleEntered', { police: car.isPolice });
  }

  private isStoryCar(m: ManagedCar) {
    for (const v of this.storyCars.values()) if (v === m) return true;
    return false;
  }

  /**
   * Out of the vehicle. `thrown`: off a two-wheeler in a crash, flying from above the seat at that
   * velocity (Mara passes through the bike for a moment, so she doesn't land on it).
   */
  private exitVehicle(force = false, thrown?: THREE.Vector3) {
    const m = this.driving;
    if (!m) return;
    const car = m.car;
    if (car instanceof Plane) {
      // Out of the cockpit only once it is down and stopped.
      if (!force && !(car.onGround && Math.abs(car.speed) < 3)) {
        this.hud.toast('Land and stop first', 'info');
        return;
      }
      car.setEngine(false);
      car.pitchIn = car.rollIn = car.yawIn = 0;
    } else if (!force && Math.abs(car.speed) > 9) {
      this.hud.toast('Slow down to get out', 'info');
      return;
    }
    let spot: THREE.Vector3 | null = null;
    if (thrown) spot = car.position.clone().setY(car.position.y + 0.6);
    else {
      const left = new THREE.Vector3(1, 0, 0).applyQuaternion(car.quaternion);
      left.y = 0;
      left.normalize();
      for (const side of [1, -1]) {
        const from = car.position.clone().setY(car.position.y + 0.6);
        const dir = left.clone().multiplyScalar(side);
        const reach = car.spec.shape.halfWidth + 1.1;
        if (!this.physics.raycast(from, dir, reach, false)) {
          spot = from.addScaledVector(dir, reach);
          break;
        }
      }
    }
    if (!spot) spot = car.position.clone().setY(car.position.y + 2);
    spot.y = Math.max(spot.y, this.groundY(spot.x, spot.z) + 0.05);
    this.player.teleport(spot, car.heading);
    if (thrown) {
      if (car instanceof Car) this.player.ignoreBody(car.bodyId, 0.6);
      this.player.knockBack(thrown, 2.2);
    }
    this.player.visible = true;
    car.occupied = false;
    car.isPlayerCar = false;
    car.throttle = car.brake = car.steer = 0;
    car.handbrake = 1;
    car.sirenOn = false;
    this.driving = null;
    this.rig.mode = 'foot';
    if (!(car instanceof Car && car.twoWheeler)) this.audio.door();
    this.events.emit('vehicleExited', {});
  }

  // ------------------------------------------------------------------------------------------
  // StoryHost
  // ------------------------------------------------------------------------------------------

  playerPos() {
    return this.driving ? this.driving.car.position : this.player.position;
  }
  vehicleTag() {
    return this.driving?.car.tag || null;
  }
  onFoot() {
    return !this.driving;
  }
  wantedStars() {
    return this.wanted.stars;
  }
  setWanted(stars: number, lock = false) {
    this.wanted.set(stars);
    this.wanted.lockedMin = 0;
    if (lock) {
      // Keep the stars from decaying before the police have even arrived.
      this.wanted.unseen = -6;
    }
  }
  addCash(amount: number, reason: string) {
    this.save.cash = Math.max(0, this.save.cash + amount);
    this.events.emit('cash', { amount, total: this.save.cash });
    this.hud.toast(`${amount >= 0 ? '+' : '−'}${formatMoney(Math.abs(amount))}  ${reason}`, amount >= 0 ? 'cash' : 'warn');
    if (amount > 0) this.audio.cash();
  }
  setCarrying(on: boolean) {
    this.player.carrying = on;
  }
  ensureCar(tag: string, kind: CarKind, x: number, z: number, heading: number) {
    let m = this.storyCars.get(tag);
    if (m && (m.car.removed || m.car.health <= 0 || m.car.position.y < SEA_LEVEL - 1)) {
      if (this.driving === m) this.exitVehicle(true);
      if (!m.car.removed) this.vehicles.remove(m);
      m = undefined;
    }
    const pos = new THREE.Vector3(x, this.groundY(x, z) + 1.0, z);
    if (!m) {
      m = this.vehicles.spawn(kind, pos, heading, 'parked');
      m.car.tag = tag;
      m.car.handbrake = 1;
      this.storyCars.set(tag, m);
    } else if (this.driving !== m && m.car.position.distanceTo(pos) > 25) {
      m.car.teleport(pos, heading);
    }
    m.car.health = 100;
  }
  driveCar(tag: string, x: number, z: number, cruise = 11) {
    const m = this.storyCars.get(tag);
    if (!m || m.car.removed) return;
    m.driver = new Driver(m.car, this.vehicles.graph, 'route');
    m.driver.startRoute(x, z, cruise);
    m.car.occupied = true;
    m.car.handbrake = 0;
    m.car.headlightsOn = true;
  }
  carArrived(tag: string) {
    const m = this.storyCars.get(tag);
    return !!m && !m.car.removed && !!m.driver?.arrived && Math.abs(m.car.speed) < 2;
  }
  carDistance(tag: string) {
    const m = this.storyCars.get(tag);
    if (!m || m.car.removed) return Infinity;
    return m.car.position.distanceTo(this.playerPos());
  }
  removeCar(tag: string) {
    const m = this.storyCars.get(tag);
    if (!m) return;
    if (this.driving === m) this.exitVehicle(true);
    if (!m.car.removed) this.vehicles.remove(m);
    this.storyCars.delete(tag);
  }
  setHour(hour: number) {
    this.env.setHour(hour);
    this.save.hour = hour;
  }
  setWeather(w: 'clear' | 'cloudy' | 'rain' | 'fog') {
    this.env.setWeather(w, true);
  }
  setNpc(id: string, x: number, z: number, heading: number, look: HumanoidLook, inside?: string) {
    if (inside) this.interiors.ensure(inside);
    this.markers.setNpc(id, new THREE.Vector3(x, inside ? INTERIOR_FLOOR_Y : this.groundY(x, z), z), heading, look);
  }
  insideId() {
    return this.interiors.current?.id ?? null;
  }
  removeNpc(id: string) {
    this.markers.removeNpc(id);
  }
  phoneRing(caller: string) {
    this.audio.phoneRing();
    this.hud.toast(`📱 Incoming call: ${caller}`, 'info');
  }
  message(from: string, text: string) {
    this.save.messages.push({ from, text });
    this.hud.toast(`✉ ${from}: ${text}`, 'info');
  }
  toast(text: string, kind: 'info' | 'cash' | 'warn' | 'good' = 'info') {
    this.hud.toast(text, kind);
  }
  completeChapter(n: number) {
    if (!this.save.completed.includes(n)) this.save.completed.push(n);
    this.save.checkpoint = null;
    this.writeSave();
    const outline = CAMPAIGN[n - 1];
    const summary = outline.playable?.summary?.(this.flags) ?? outline.synopsis;
    const a = this.alignment;
    const leaning = (Object.entries(a).sort((x, y) => y[1] - x[1])[0][0]) as keyof typeof ENDINGS;
    setTimeout(() => {
      if (this.state !== 'playing') return;
      this.state = 'complete';
      this.updatePointerPolicy();
      this.audio.objective();
      this.menus.showComplete({
        chapter: n,
        title: CAMPAIGN[n - 1].title,
        summary: `${summary}<br><br><span class="align">Path so far: Protect ${a.protect} · Cash out ${a.cashout} · Expose ${a.expose} — leaning toward “${ENDINGS[leaning].title}”.</span>`,
        next: !CAMPAIGN[n]
          ? 'That is the end of the story so far. Courier jobs are open on your phone (Tab).'
          : CAMPAIGN[n].playable
            ? `Next: Chapter ${n + 1}, “${CAMPAIGN[n].title}” — ${CAMPAIGN[n].synopsis}<br>Play it now, or start it later from the phone (Tab → Story).`
            : `Next: Chapter ${n + 1}, “${CAMPAIGN[n].title}” — ${CAMPAIGN[n].synopsis}<br><b>Not in this build yet.</b> Courier jobs are open on your phone (Tab).`,
        onContinue: () => {
          this.menus.hide();
          this.state = 'playing';
          this.updatePointerPolicy();
          this.enterFreeRoam();
        },
        onNext: CAMPAIGN[n]?.playable
          ? () => {
              this.menus.hide();
              this.state = 'playing';
              this.updatePointerPolicy();
              this.startChapter(n + 1, null);
            }
          : undefined,
      });
    }, 900);
  }

  // ------------------------------------------------------------------------------------------
  // RunnerUI / PhoneHost
  // ------------------------------------------------------------------------------------------

  private runnerUI(): RunnerUI {
    return {
      setObjective: (text, timer) => this.hud.setObjective(text, timer),
      hint: (text) => this.hud.setHint(text),
      setMarker: (pos) => {
        this.objectiveRaw = pos;
        this.carMarkerTag = null;
        this.placeObjectiveMarker();
      },
      setCarMarker: (tag) => {
        this.carMarkerTag = tag;
        if (tag) {
          const m = this.storyCars.get(tag);
          if (m) this.markers.show(m.car.position.x, m.car.position.y, m.car.position.z);
        }
      },
      dialogue: (lines: Line[], mode, onDone) => {
        this.dialogue.start(lines, mode, this, onDone);
        this.updatePointerPolicy();
      },
      title: (t, sub, sec) => this.hud.title(t, sub, sec),
      failed: (reason) => {
        this.audio.fail();
        this.hud.big('MISSION FAILED', reason, 'fail', 3);
        this.hud.setHint(null);
      },
      restoreCheckpoint: (spawn) => this.restoreCheckpoint(spawn),
      checkpointReached: () => this.writeSave(),
      objectiveComplete: () => this.audio.objective(),
    };
  }

  private restoreCheckpoint(spawn: CheckpointSpawn) {
    this.flashFade();
    if (this.driving) this.exitVehicle(true);
    this.wanted.clear();
    this.police.despawnAll();
    this.player.health = 100;
    this.player.knockdown = 0;
    if (spawn.car) {
      this.ensureCar(spawn.car.tag, spawn.car.kind, spawn.car.x, spawn.car.z, spawn.car.heading);
      const m = this.storyCars.get(spawn.car.tag)!;
      m.car.teleport(new THREE.Vector3(spawn.car.x, this.groundY(spawn.car.x, spawn.car.z) + 1, spawn.car.z), spawn.car.heading);
    }
    if (spawn.inside) this.interiors.ensure(spawn.inside);
    const sy = spawn.inside ? INTERIOR_FLOOR_Y + 0.05 : this.groundY(spawn.x, spawn.z) + 0.1;
    this.player.teleport(new THREE.Vector3(spawn.x, sy, spawn.z), spawn.heading);
    this.updateIndoor();
    this.player.carrying = !!spawn.carrying;
    this.rig.snapBehind(spawn.heading);
    if (spawn.inCar && spawn.car) {
      const m = this.storyCars.get(spawn.car.tag);
      if (m) this.enterVehicle(m);
    }
  }

  // ------------------------------------------------------------------------------------------
  // Interiors
  // ------------------------------------------------------------------------------------------

  /**
   * Follow the player in and out of interiors, whichever way they got there (door, checkpoint, load).
   * `force` applies the lighting, camera, flags and ambience even when the room hasn't changed (after
   * the interiors were reset behind its back).
   */
  private updateIndoor(force = false) {
    const def = this.driving ? null : this.interiors.containing(this.player.position);
    if (def === this.interiors.current && !force) return;
    this.interiors.setCurrent(def);
    this.env.setIndoor(def ? def.light : null);
    this.rig.indoor = !!def;
    this.player.indoor = !!def;
    this.audio.setIndoor(def ? def.ambience : null);
    this.placeObjectiveMarker();
  }

  private enterInterior(def: InteriorDef) {
    this.flashFade();
    this.audio.door();
    this.interiors.ensure(def.id); // builds the room (and its colliders) before Mara arrives
    const s = this.interiors.spawnInside(def);
    this.player.teleport(s.pos, s.heading);
    this.rig.snapBehind(s.heading);
    this.updateIndoor();
    this.hud.toast(def.name, 'info');
    this.events.emit('interiorEntered', { id: def.id });
  }

  private leaveInterior() {
    const def = this.interiors.current;
    if (!def) return;
    this.flashFade();
    this.audio.door();
    const s = doorStep(def);
    this.player.teleport(new THREE.Vector3(s.x, this.groundY(s.x, s.z) + 0.1, s.z), s.heading);
    this.rig.snapBehind(s.heading);
    this.updateIndoor();
    this.events.emit('interiorExited', { id: def.id });
  }

  private useInteractable(it: Interactable) {
    if (it.cost && this.save.cash < it.cost) {
      this.hud.toast(`Not enough cash (${formatMoney(it.cost)})`, 'warn');
      return;
    }
    switch (it.action) {
      case 'sleep':
        if (this.runner.active) {
          this.hud.toast('Not now: the job is still on.', 'warn');
          return;
        }
        this.flashFade();
        this.env.hour = 8;
        this.save.hour = 8;
        this.player.health = 100;
        this.writeSave(true);
        this.hud.toast('Slept until 08:00. Game saved.', 'good');
        break;
      case 'eat':
      case 'heal':
        this.addCash(-(it.cost ?? 0), it.action === 'eat' ? 'Thali at the dhaba' : 'First-aid kit');
        this.player.health = 100;
        this.audio.confirm();
        break;
      case 'chai':
        this.addCash(-(it.cost ?? 0), 'Cutting chai');
        this.player.health = Math.min(100, this.player.health + 30);
        this.audio.confirm();
        break;
    }
  }

  /** Show the story marker: in the room if Mara is inside it, otherwise at the building's door. */
  private placeObjectiveMarker() {
    const pos = this.objectiveRaw;
    if (this.carMarkerTag) return;
    if (!pos) {
      this.objectivePos = null;
      this.markers.hide();
      return;
    }
    if (pos.inside && this.interiors.current?.id !== pos.inside) {
      const s = doorStep(INTERIORS[pos.inside]);
      this.objectivePos = { x: s.x, z: s.z };
      this.markers.show(s.x, this.groundY(s.x, s.z), s.z);
    } else {
      this.objectivePos = { x: pos.x, z: pos.z };
      this.markers.show(pos.x, pos.inside ? INTERIOR_FLOOR_Y : this.groundY(pos.x, pos.z), pos.z);
    }
  }

  private flashFade() {
    this.hud.fade(true);
    this.fading = true;
    setTimeout(() => {
      this.hud.fade(false);
      this.fading = false;
    }, 450);
  }

  private cheatHost(): CheatHost {
    return {
      addCash: (a, r) => this.addCash(a, r),
      heal: () => {
        this.player.health = 100;
        this.player.stamina = 100;
      },
      clearWanted: () => this.wanted.clear(),
      repairCar: () => {
        const m = this.driving;
        if (!m) return false;
        m.car.health = 100;
        if (m.car.upsideDown) m.car.teleport(m.car.position.clone().setY(m.car.position.y + 1.5), m.car.heading);
        return true;
      },
      spawnCar: (kind) => {
        const k: CarKind = kind === 'random' ? this.spawnDeck.next() : kind;
        const p = this.playerPos();
        const h = this.driving ? this.driving.car.heading : this.player.facing;
        // Find a clear spot near the player: not inside a building, not on top of another car.
        // Long vehicles (buses, trucks, tractor-trolleys) park further ahead.
        const reach = CAR_SPECS[k].shape.halfLength + 1.5;
        const sx = Math.cos(h), sz = -Math.sin(h);
        const tries: [number, number][] = [[1, 0], [1, 3.5], [1, -3.5], [0, 4 + reach * 0.3], [0, -4 - reach * 0.3], [1.6, 0], [1.6, 4], [1.6, -4], [2.2, 0]];
        let x = p.x + Math.sin(h) * (reach + 3), z = p.z + Math.cos(h) * (reach + 3);
        for (const [f0, sd] of tries) {
          const f = f0 ? f0 * (reach + 3) : 0;
          const cx = p.x + Math.sin(h) * f + sx * sd, cz = p.z + Math.cos(h) * f + sz * sd;
          if (insideBuilding(cx, cz, 1.4 + reach * 0.3)) continue;
          if (this.vehicles.cars.some((c) => Math.hypot(c.car.position.x - cx, c.car.position.z - cz) < 4 + reach)) continue;
          x = cx; z = cz;
          break;
        }
        const m = this.vehicles.spawn(k, new THREE.Vector3(x, terrainHeight(x, z) + 1.2, z), h, 'parked');
        m.car.occupied = false;
        return m.car.spec.name;
      },
      setWeather: (w) => this.env.setWeather(w, true),
      setHour: (h) => this.env.setHour(h),
      toggle: (f) => {
        this.cheatFlags[f] = !this.cheatFlags[f];
        if (f === 'emptyStreets' || f === 'rushHour') this.applyDensity();
        this.player.jumpBoost = this.cheatFlags.moonJump ? 2.6 : 1;
        return this.cheatFlags[f];
      },
      toast: (t) => this.hud.toast(t, 'info'),
    };
  }

  /** Traffic and crowd targets from settings and cheats. */
  private applyDensity() {
    const g = this.graphics.settings;
    const k = this.cheatFlags.emptyStreets ? 0 : this.cheatFlags.rushHour ? 2 : 1;
    this.vehicles.trafficTarget = Math.round(9 * g.traffic * k);
    this.flow.target = Math.round(75 * g.traffic * k);
    this.peds.target = Math.round(26 * g.crowd * (this.cheatFlags.emptyStreets ? 0 : k));
  }

  private phoneHost(): PhoneHost {
    return {
      codes: () => CHEATS.map((c) => ({ code: c.code, effect: c.effect })),
      runCode: (code) => this.cheats.run(code),
      chapters: () => CAMPAIGN.map((c) => ({
        n: c.number, title: c.title, act: c.act,
        status: this.save.completed.includes(c.number) ? 'done'
          : c.playable && CAMPAIGN.every((o) => o.number >= c.number || this.save.completed.includes(o.number)) ? 'current'
            : c.playable ? 'locked' : 'coming',
      })),
      storyStatus: () => {
        if (this.runner.active) return `Chapter ${this.save.chapter}: ${CAMPAIGN[this.save.chapter - 1].title}`;
        const next = CAMPAIGN.find((c) => c.playable && !this.save.completed.includes(c.number));
        return next ? `Chapter ${next.number} is ready: ${next.title}` : this.save.completed.length ? 'Chapter 3 arrives in a later build' : 'No active chapter';
      },
      playChapter: (n) => {
        if (this.runner.active) return 'Finish the current mission first';
        if (this.wanted.stars > 0) return 'Lose the police first';
        if (this.jobs.job) this.jobs.cancel();
        this.startChapter(n, null);
        return null;
      },
      alignment: () => this.alignment,
      jobStatus: () => {
        const j = this.jobs.job;
        if (!j) return null;
        return j.stage === 'pickup' ? `Pick up at ${j.from.name}` : `Deliver to ${j.to.name} · ${formatMoney(j.pay)}`;
      },
      canStartJob: () => (this.runner.active ? 'Finish the story mission first' : this.wanted.stars > 0 ? 'Lose the police first' : null),
      startJob: () => {
        const j = this.jobs.start(this.playerPos());
        this.hud.toast(`New job: pick up at ${j.from.name}`, 'info');
        this.audio.confirm();
      },
      cancelJob: () => {
        this.jobs.cancel();
        this.hud.setObjective(null);
        this.markers.hide();
      },
      taxiDestinations: () => ['depot', 'apartment', 'warehouse', 'pier7', 'cannery', 'hospital', 'airfield', 'diner', 'lookout', 'bistro'].map((id) => ({ id, name: LOCATIONS[id].name })),
      taxi: (id) => this.taxi(id),
      messages: () => this.save.messages,
      save: () => this.writeSave(true),
      mapInfo: () => {
        const p = this.playerPos();
        const t = this.currentTarget();
        return { x: p.x, z: p.z, heading: 0, objective: t };
      },
      mapImage: () => this.hud.minimap.base,
      openMap: () => { this.phone.close(); this.openMap(); },
    };
  }

  private taxi(id: string): string | null {
    if (this.wanted.stars > 0) return 'No cab will stop for someone the police are chasing.';
    if (this.save.cash < 25) return 'You cannot afford the fare.';
    const loc = LOCATIONS[id];
    if (!loc) return 'Unknown destination.';
    if (this.driving) this.exitVehicle(true);
    this.addCash(-25, `Taxi to ${loc.name}`);
    this.hud.fade(true);
    this.fading = true;
    setTimeout(() => {
      const h = loc.heading ?? 0;
      const x = loc.x - Math.sin(h) * 2, z = loc.z - Math.cos(h) * 2;
      this.player.teleport(new THREE.Vector3(x, this.groundY(x, z) + 0.1, z), h);
      this.rig.snapBehind(h);
      this.env.setHour(this.env.hour + 0.5);
      this.hud.fade(false);
      this.fading = false;
    }, 700);
    return null;
  }

  /** The full-screen map (from the minimap, M, or the phone). */
  private openMap() {
    if (this.state !== 'playing' || this.dialogue.blocking || this.bigMap.open) return;
    this.bigMap.show();
    this.updatePointerPolicy();
  }

  private currentTarget(): { x: number; z: number } | null {
    if (this.runner.active) {
      if (this.carMarkerTag) {
        const m = this.storyCars.get(this.carMarkerTag);
        return m ? { x: m.car.position.x, z: m.car.position.z } : null;
      }
      return this.objectivePos;
    }
    const t = this.jobs.target;
    return t ? { x: t.x, z: t.z } : null;
  }

  // ------------------------------------------------------------------------------------------
  // Frame loop
  // ------------------------------------------------------------------------------------------

  start() {
    const loop = () => {
      requestAnimationFrame(loop);
      const now = performance.now();
      // No context, no frames: the world waits (rather than running on unseen) until it is back.
      if (this.contextLost) { this.lastTime = now; return; }
      if (this.qaFrozen) { this.lastTime = now; this.frozenFrame(); return; }
      if (this.graphics.throttle(now)) return;
      const raw = (now - this.lastTime) / 1000;
      const dt = Math.min(0.05, raw);
      this.lastTime = now;
      this.govern(raw);
      this.frame(dt);
    };
    requestAnimationFrame(loop);
  }

  /** QA (canvas inspector): the world is held still, but frames keep being drawn. */
  qaFrozen = false;

  private frozenFrame() {
    this.renderer.info.reset();
    this.graphics.render();
    this.frameCalls = this.renderer.info.render.calls;
    this.frameTriangles = this.renderer.info.render.triangles;
  }

  /**
   * QA: a named, repeatable scene for screenshots (the skills' canvas inspector drives this through
   * window.__THREE_GAME_TEST_HOOKS__, see main.ts). Story stopped, clear weather.
   *  - street:  on foot in the market at mid-morning (crowds, shops, traffic)
   *  - driving: in the courier car on the market road, late afternoon
   *  - night:   the same at 21:00 (street lights, headlights, lamp pools)
   */
  debugScene(name: string) {
    if (name !== 'street' && name !== 'driving' && name !== 'night') throw new Error(`unknown state "${name}"`);
    if (this.state !== 'playing') { this.menus.hide(); this.newGame(); }
    this.runner.stop();
    this.dialogue.cancel();
    this.hud.setObjective(null);
    this.hud.setHint(null);
    this.env.setWeather('clear');
    this.env.setHour(name === 'street' ? 10 : name === 'driving' ? 16.5 : 21);
    const l = LOCATIONS.market;
    if (name === 'street') {
      if (this.driving) this.exitVehicle(true);
      this.debugTeleport(l.x, l.z, l.heading ?? 0);
    } else {
      this.ensureCar('courier', 'courier', l.carX!, l.carZ!, l.heading ?? 0);
      const m = this.storyCars.get('courier')!;
      if (this.driving !== m) {
        if (this.driving) this.exitVehicle(true);
        this.enterVehicle(m);
      }
      this.debugTeleport(l.carX!, l.carZ!, l.heading ?? 0);
    }
    return { state: name };
  }

  /** QA: a driver for the player's own car (see debugAutopilot). */
  private qaAutopilot: Driver | null = null;
  /** QA: every hard hit the player's car took, with what was around it (see debugAutopilot). */
  qaImpacts: Record<string, unknown>[] | null = null;

  /**
   * QA: drive the player's car along the roads to (x, z) at `cruise` m/s, recording each impact
   * over 3 m/s with every body near the car. Wanders on once there. Null (x) stops it.
   */
  debugAutopilot(x: number | null, z = 0, cruise = 14) {
    const car = this.driving?.car;
    if (x === null || !(car instanceof Car)) { this.qaAutopilot = null; return false; }
    this.qaAutopilot = new Driver(car, this.vehicles.graph, 'route');
    this.qaAutopilot.startRoute(x, z, cruise);
    this.qaImpacts ??= [];
    return true;
  }

  private qaRecordImpact(car: Car) {
    const ph = this.physics, J = ph.J;
    const p = car.position;
    const v = car.body.GetLinearVelocity();
    const after = { x: v.GetX(), y: v.GetY(), z: v.GetZ() };
    const before = car.velocityBefore;
    const near: Record<string, unknown>[] = [];
    const ids = new J.BodyIDVector();
    ph.system.GetBodies(ids);
    const lock = ph.system.GetBodyLockInterfaceNoLock();
    const own = car.body.GetID().GetIndexAndSequenceNumber();
    for (let i = 0; i < ids.size(); i++) {
      const b = lock.TryGetBody(ids.at(i));
      if (!J.getPointer(b) || b.GetID().GetIndexAndSequenceNumber() === own) continue;
      const bb = b.GetWorldSpaceBounds();
      const x0 = bb.mMin.GetX(), y0 = bb.mMin.GetY(), z0 = bb.mMin.GetZ();
      const x1 = bb.mMax.GetX(), y1 = bb.mMax.GetY(), z1 = bb.mMax.GetZ();
      if (x1 - x0 > 300 || z1 - z0 > 300) continue; // the ground, the world bounds
      const dx = Math.max(x0 - p.x, 0, p.x - x1), dz = Math.max(z0 - p.z, 0, p.z - z1);
      if (Math.hypot(dx, dz) > 3.5) continue;
      const mt = b.GetMotionType();
      const lv = b.GetLinearVelocity();
      near.push({
        id: b.GetID().GetIndexAndSequenceNumber() & 0x7fffff,
        type: mt === J.EMotionType_Static ? 'static' : mt === J.EMotionType_Kinematic ? 'kinematic' : 'dynamic',
        layer: b.GetObjectLayer(), sensor: b.IsSensor(), tag: b.GetUserData(), vehicle: !!ph.vehicleInfo(b),
        gap: +Math.hypot(dx, dz).toFixed(2), size: [x1 - x0, y1 - y0, z1 - z0].map((n) => +n.toFixed(2)), y0: +y0.toFixed(2),
        v: [lv.GetX(), lv.GetY(), lv.GetZ()].map((n) => +n.toFixed(1)),
      });
    }
    J.destroy(ids);
    const peds = this.peds.peds.filter((q) => q.position.distanceTo(p) < 5).map((q) => ({ state: q.state, full: !!q.full, d: +q.position.distanceTo(p).toFixed(2), body: !!q.body3 }));
    const flows = this.flow.flows.filter((f) => f.pos.distanceTo(p) < 8).map((f) => ({ kind: f.kind, d: +f.pos.distanceTo(p).toFixed(2), body: !!f.body }));
    this.qaImpacts!.push({
      t: +this.sessionTime.toFixed(2), impact: +car.impact.toFixed(2), health: Math.round(car.health),
      pos: [p.x, p.y, p.z].map((n) => +n.toFixed(2)), heading: +car.heading.toFixed(2),
      before: [before.x, before.y, before.z].map((n) => +n.toFixed(2)), after: [after.x, after.y, after.z].map((n) => +n.toFixed(2)),
      upY: +car.upY.toFixed(2), near, peds, flows,
    });
  }

  /** QA: what the renderer and physics did last frame (the canvas inspector's diagnostics). */
  debugDiagnostics() {
    const mem = this.renderer.info.memory;
    return {
      renderer: { calls: this.frameCalls, triangles: this.frameTriangles, geometries: mem.geometries, textures: mem.textures },
      fps: Math.round(this.fps * 10) / 10,
      simMs: Math.round(this.simMs * 100) / 100,
      renderMs: Math.round(this.renderMs * 100) / 100,
      pixelRatio: this.renderer.getPixelRatio(),
      preset: this.graphics.settings.preset,
      state: this.state,
    };
  }

  frame(dt: number) {
    this.input.update();
    this.frameCount++;
    const now = performance.now();
    if (now - this.fpsAccum > 1000) {
      this.fps = (this.frameCount * 1000) / (now - this.fpsAccum);
      this.hud.setFps(this.fps);
      this.frameCount = 0;
      this.fpsAccum = now;
    }
    if (this.input.pressed('mute')) this.hud.toast(this.audio.toggleMute() ? 'Sound off' : 'Sound on', 'info');

    if (this.state === 'title') {
      this.titleAngle += dt * 0.05;
      this.rig.cinematicPos.set(Math.sin(this.titleAngle) * 420, 140, Math.cos(this.titleAngle) * 420 + 40);
      this.rig.cinematicTarget.set(0, 20, 40);
      this.rig.update(dt, this.rig.cinematicTarget, 0, 0);
      this.env.update(dt * 4, this.rig.cinematicTarget, this.camera);
      this.menus.update(this.input);
      this.graphics.render();
      return;
    }
    if (this.state === 'paused' || this.state === 'complete') {
      this.menus.update(this.input);
      this.graphics.render();
      return;
    }

    // --- Playing ---------------------------------------------------------------------------
    this.sessionTime += dt;
    this.save.stats.playSeconds += dt;
    const input = this.input;
    if (input.pressed('pause') && !this.phone.open && !this.bigMap.open) {
      this.pause();
      return;
    }
    if (input.pressed('map') && !this.phone.open && !this.bigMap.open) this.openMap();
    if (input.pressed('phone') && !this.dialogue.blocking && !this.phone.open && !this.bigMap.open) {
      this.phone.show();
      this.updatePointerPolicy();
    } else this.phone.update(input);
    if (this.dialogue.active) this.dialogue.update(dt, input);

    const locked = this.dialogue.blocking || this.phone.open || this.bigMap.open || this.fading || this.runner.inConversation;
    this.hud.root.classList.toggle('in-dialogue', this.dialogue.blocking);
    this.touch.setContext(!this.phone.open && !this.bigMap.open, this.driving ? 'vehicle' : 'foot');

    // Player control.
    let prompt: string | null = null;
    if (this.driving && this.driving.car instanceof Plane) {
      const pl = this.driving.car;
      this.flyPlane(pl, input, dt, locked);
      this.hornOn = false;
      if (!locked) prompt = pl.stalled ? 'STALL: ease the stick forward' : pl.pullUp ? 'PULL UP' : pl.boundary ? 'Edge of the map: turning back' : null;
    } else if (this.driving) {
      const car = this.driving.car;
      if (locked) {
        car.throttle = 0; car.brake = 1; car.steer = 0; car.handbrake = 1;
      } else {
        car.throttle = input.throttle;
        car.brake = input.brake;
        car.steer = input.moveX;
        car.handbrake = input.isDown('handbrake') ? 1 : 0;
        // Turbo cheat: an extra shove along the car's nose while accelerating.
        if (this.cheatFlags.turbo && car.throttle > 0.1 && car.speed < 70) car.addImpulse(this._fx.copy(car.forward).multiplyScalar(car.spec.mass * 6 * dt * car.throttle));
        if (input.pressed('interact')) this.exitVehicle();
        if (input.pressed('flip') && (car.upsideDown || Math.abs(car.speed) < 2)) {
          car.reset();
          this.hud.toast('Car reset', 'info');
        }
        if (car.upsideDown && Math.abs(car.speed) < 1) prompt = 'Flip the car (R / X)';
      }
      this.hornOn = !locked && input.isDown('horn');
      if (this.hornOn) this.peds.scare(car.position, 18);
    } else {
      this.hornOn = false;
      const mx = locked ? 0 : input.moveX, my = locked ? 0 : input.moveY;
      const wasGrounded = this.player.grounded;
      const fallSpeed = -this.player.velocity.y;
      const jumpPressed = !locked && input.pressed('jump');
      this.player.update(dt, mx, my, this.rig.lookYaw, !locked && input.isDown('sprint'), jumpPressed, !locked && input.isDown('jump'));
      this.footstepSounds(dt, wasGrounded, fallSpeed, jumpPressed);
      if (!locked) {
        if (this.runner.interactPrompt) {
          prompt = this.runner.interactPrompt;
          if (input.pressed('interact')) this.runner.requestInteract();
        } else if (this.player.inWater && this.player.waterTime > 2.5) {
          prompt = 'Climb out of the water';
          if (input.pressed('interact')) this.rescueFromWater('Mara hauled herself out of the pond.');
        } else if (this.interiors.current && this.interiors.atExit(this.player.position)) {
          prompt = `Leave ${this.interiors.current.name}`;
          if (input.pressed('interact')) this.leaveInterior();
        } else if (this.interiors.current && this.interiors.interactableNear(this.player.position)) {
          const it = this.interiors.interactableNear(this.player.position)!;
          prompt = it.prompt;
          if (input.pressed('interact')) this.useInteractable(it);
        } else if (!this.interiors.current && this.player.knockdown <= 0 && this.interiors.doorNear(this.player.position.x, this.player.position.z)) {
          const def = this.interiors.doorNear(this.player.position.x, this.player.position.z)!;
          if (this.wanted.stars > 0) prompt = 'The door is locked while the police are after you';
          else {
            prompt = `Enter ${def.name}`;
            if (input.pressed('interact')) this.enterInterior(def);
          }
        } else if (this.player.knockdown <= 0) {
          const near = this.nearestEnterableCar(1.8);
          if (near) {
            const c = near.car;
            const two = c instanceof Car && c.twoWheeler;
            prompt = c.isPolice ? 'Steal the police cruiser'
              : two && (c.tumbling || c.upY < 0.8) ? `Pick up the ${c.spec.name}`
              : near.role === 'traffic' || near.role === 'wreck' ? `Take the ${c.spec.name}`
              : two ? `Ride the ${c.spec.name}` : `Drive the ${c.spec.name}`;
            if (input.pressed('interact')) {
              this.enterVehicle(near);
              prompt = null;
            }
          }
        }
      }
    }
    this.hud.prompt(prompt, input.lastDevice === 'gamepad' ? 'Y' : input.lastDevice === 'touch' ? 'ACT' : 'E');

    // AI.
    const focus = this.playerPos();
    const camFwd = this._camFwd;
    this.camera.getWorldDirection(camFwd);
    camFwd.y = 0;
    camFwd.normalize();
    this.vehicles.updateTraffic(dt, focus, camFwd);
    // Street traffic (scooters, autos, buses, trucks) moves first; the physics cars then treat it as obstacles.
    // Aircraft in the air are not road traffic: they are not run down or steered round.
    const cars = this._cars;
    cars.length = 0;
    for (const m of this.vehicles.cars) if (!(m.car instanceof Plane) || m.car.onGround) cars.push(m.car);
    this.flow.hour = this.env.hour;
    this.flow.update(dt, focus, camFwd, cars, this.peds.crossing, this.driving ? null : this.player);
    this.audio.hornsAt(this.flow.hornEvents);
    this.streetAudioTimer -= dt;
    if (this.streetAudioTimer <= 0) {
      this.streetAudioTimer = 0.5;
      const near = this.peds.countNear(35);
      this.audio.street.crowd = Math.min(1, near / 45);
      this.audio.street.traffic = Math.min(1, this.flow.obstaclesNear(focus, 40).length / 12);
    }
    const obstacleList = this._obstacles;
    obstacleList.length = 0;
    for (const o of this.peds.obstacles) obstacleList.push(o);
    for (const c of cars) obstacleList.push(c);
    for (const o of this.flow.obstaclesNear(focus, 160)) obstacleList.push(o);
    if (!this.driving) obstacleList.push(this.player);
    // (Each driver skips its own car in the list.)
    for (const m of this.vehicles.cars) if (m.driver) m.driver.update(dt, obstacleList);
    // QA autopilot: drives the player's own car, blind (an empty obstacle list), like a player who
    // trusts that a clear-looking road is clear.
    if (this.qaAutopilot && this.driving?.car === this.qaAutopilot.car) this.qaAutopilot.update(dt, []);

    // Fixed-step physics: vehicles, cones and debris advance in exact 1/60 s steps (the same
    // handling, suspension and crash response at any frame rate); visuals interpolate between
    // the last two steps. At most 4 steps per frame, so a slow frame cannot spiral.
    for (const m of this.vehicles.cars) m.car.headlightsOn = this.env.night > 0.35 || this.env.weather === 'fog' || this.env.weather === 'rain';
    this.physAcc = Math.min(this.physAcc + dt, PHYSICS_STEP * 4);
    let steps = 0;
    while (this.physAcc >= PHYSICS_STEP) {
      this.physicsStep();
      this.physAcc -= PHYSICS_STEP;
      steps++;
    }
    this.physicsDebug.stepsThisFrame = steps;
    const alpha = this.physAcc / PHYSICS_STEP;
    for (const m of this.vehicles.cars) m.car.interpolate(alpha);
    if (this.physicsDebug.enabled) this.physicsDebug.update(dt, this.playerPos(), this.driving ? null : this.player, this.debugVehicleLine());

    this.vehicleEffects(dt);
    this.knocks.length = 0;
    this.props.update(dt, this.knocks);
    this.updateIndoor();
    this.interiors.update(dt, this.env.day, this.env.night, this.knocks, this.driving ? undefined : this.player);
    for (const k of this.knocks) {
      this.audio.knock(k.strength, k.at);
      this.particles.emit('dust', k.at, 2, 1, undefined, 0.8);
    }
    this.particles.update(dt);
    if (!this.driving) this.checkPlayerHitByCars();
    this.handleWater(dt);

    this.peds.hour = this.env.hour;
    for (const h of this.debugPeople) {
      h.update(dt);
      h.lateUpdate(dt);
    }
    this.peds.update(dt, focus, cars, (car, speed) => {
      this.rig.addTrauma(car.isPlayerCar ? 0.35 : 0);
      this.audio.thud();
      if (car.isPlayerCar) {
        this.wanted.add(30, 'Hit a pedestrian');
        this.events.emit('pedHit', { speed });
      }
    }, camFwd);

    // Police and wanted level.
    const targetVel = this.driving ? this.driving.car.velocity : this.player.velocity;
    const playerSpeed = this.driving ? this.driving.car.speed : Math.hypot(this.player.velocity.x, this.player.velocity.z);
    const { seen, busted } = this.police.update(dt, this.wanted.stars, focus, targetVel, playerSpeed, camFwd);
    this.wanted.update(dt, seen);
    if (this.driving && Math.abs(this.driving.car.speed) > 27) {
      const nearCop = this.police.units.some((u) => u.car.position.distanceTo(focus) < 40 && !u.car.isPlayerCar);
      if (nearCop) this.wanted.add(12, 'Speeding past a patrol car', 'speeding', 6);
    }
    if (busted) this.onBusted();
    if (this.player.health <= 0 && !this.fading) this.onDowned();

    // Story and side jobs.
    if (this.runner.active) this.runner.update(dt);
    else this.updateJobs(dt);

    // Markers follow cars when the objective is "get in".
    if (this.carMarkerTag) {
      const m = this.storyCars.get(this.carMarkerTag);
      if (m) this.markers.follow(m.car.position);
    }
    const target = this.currentTarget();
    this.hud.setDistance(target ? Math.hypot(target.x - focus.x, target.z - focus.z) : null);

    // Stats.
    if (this.driving) this.save.stats.distanceKm += this.lastPos.distanceTo(focus) / 1000;
    // A cut (teleport, respawn, interior door) streams things in: don't judge the frame rate on it.
    if (this.lastPos.distanceToSquared(focus) > 40 * 40) this.governor.settle();
    this.lastPos.copy(focus);

    this.updateCamera(dt);
    // The reflection probe sits over the player: keep the player, their car and particles out of it.
    this.probeHidden.length = 0;
    this.probeHidden.push(this.player.model.root, ...this.particles.objects, this.peds.root, this.flow.root);
    if (this.driving) this.probeHidden.push(this.driving.car.visual.root);
    // Indoors the reflection probe sees the room only.
    if (this.interiors.current) for (const o of this.outdoorObjects()) this.probeHidden.push(o);
    this.env.probeHidden = this.probeHidden;
    this.renderer.info.reset();
    // City clutter is drawn while it covers more than a pixel or two at the current resolution
    // (three pixels on High; lower presets, and the frame-rate governor, let it go sooner).
    const pxPerRad = this.renderer.domElement.height / Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    cullInstanceCells(this.camera.position, this.graphics.settings.drawDistance, pxPerRad, clutterPixels(this.graphics.settings));
    for (const m of this.vehicles.planes()) m.car.updateLod(this.camera.position);
    this.env.update(dt, focus, this.camera);
    if (worldUniforms.uWet.value > 0.03) this.flow.vehicleLights(this.camera.position, worldUniforms.uCarRefl.value, this.interiors.current ? 0 : this.env.night);
    else worldUniforms.uCarRefl.value.fill(0);
    this.city.airfield.update(dt, this.env.night, this.env.rain, this.camera.position, performance.now() / 1000);
    this.graphics.setNight(this.env.night, !!this.interiors.current);
    this.markers.update(dt, this.camera.position);
    this.updateHeadlight();
    this.updateHud(dt, target);
    this.updateAudio(dt);
    const tRender = performance.now();
    this.simMs = this.simMs * 0.9 + (tRender - now) * 0.1;
    // Rooms sit 60 m under the street: nothing outdoors can show while Mara is inside, but the
    // whole city was still drawn (and shadowed) behind the walls, ~400 draw calls for nothing.
    // Hidden for the render only, so game code never sees the change.
    const hidden = this.interiors.current ? this.outdoorObjects() : null;
    if (hidden) for (const o of hidden) o.visible = false;
    this.graphics.render();
    if (hidden) for (const o of hidden) o.visible = true;
    this.renderMs = this.renderMs * 0.9 + (performance.now() - tRender) * 0.1;
    this.frameCalls = this.renderer.info.render.calls;
    this.frameTriangles = this.renderer.info.render.triangles;
  }

  /**
   * One fixed physics step: driver inputs, the solver, crashes (street traffic hit hard enough is
   * swapped for physics vehicles, light vehicles thrown by heavy ones), then every vehicle reads
   * its new state back and impacts are dealt with.
   */
  private physicsStep() {
    for (const m of this.vehicles.cars) m.car.prePhysics(PHYSICS_STEP);
    const t0 = performance.now();
    this.physics.step(PHYSICS_STEP);
    const dbg = this.physicsDebug;
    dbg.stepMs += (performance.now() - t0 - dbg.stepMs) * 0.1;
    dbg.afterStep();
    const mine = this.driving?.car;
    this.crashes.resolve(mine instanceof Car ? mine : null);
    for (const m of this.vehicles.cars) m.car.postPhysics(PHYSICS_STEP);
    if (this.qaImpacts && mine instanceof Car && mine.impact > 3) this.qaRecordImpact(mine);
    this.handleImpacts();
    if (this.crashes.ridersThrownByPlayer) this.wanted.add(25, 'Knocked a rider off', 'rider', 4);
  }

  private outdoorList: THREE.Object3D[] = [];
  /**
   * Top-level things that are outdoors and currently shown: everything but lights, cameras and what
   * sits down at room level (the room itself, Mara, people and markers placed inside).
   */
  private outdoorObjects() {
    const list = this.outdoorList;
    list.length = 0;
    for (const o of this.scene.children) {
      if (!o.visible || (o as THREE.Light).isLight || (o as THREE.Camera).isCamera || o.userData.keepIndoor) continue;
      if (o.position.y < INTERIOR_FLOOR_Y + 30) continue;
      list.push(o);
    }
    return list;
  }

  private updateCamera(dt: number) {
    const input = this.input;
    const lookX = this.phone.open || this.menus.open || this.bigMap.open ? 0 : input.lookX;
    const lookY = this.phone.open || this.menus.open || this.bigMap.open ? 0 : input.lookY;
    if (input.pressed('pov') && !this.phone.open && !this.menus.open) {
      this.rig.firstPerson = !this.rig.firstPerson;
      this.toast(this.rig.firstPerson ? 'First-person view (V to switch back)' : 'Third-person view', 'info');
    }
    if (input.pressed('physicsDebug')) {
      const on = this.physicsDebug.toggle();
      this.toast(on ? 'Physics debug view on (F3)' : 'Physics debug view off', 'info');
    }
    const fp = this.rig.firstPerson && !this.interiors.current;
    if (this.driving) {
      const car = this.driving.car;
      if (car instanceof Car) car.hideRider = fp;
      const eye = fp ? this.seatEye(car) : undefined;
      this.rig.update(dt, car.renderPosition, lookX, lookY, { heading: car.heading, speed: car.speed, lookBehind: input.isDown('lookBehind'), reset: input.pressed('cameraReset'), eye, frame: fp ? car.visual.root.quaternion : undefined });
    } else {
      if (input.pressed('cameraReset')) this.rig.snapBehind(this.player.facing);
      let eye: THREE.Vector3 | undefined;
      if (fp) {
        // Eyes just in front of the face; Mara's own model is hidden so it can't block the view.
        const yaw = this.rig.lookYaw;
        eye = this.fpEye.set(this.player.position.x - Math.sin(yaw) * 0.14, this.player.position.y + 1.56 - this.player.model.down * 1.1, this.player.position.z - Math.cos(yaw) * 0.14);
      }
      this.rig.update(dt, this.player.position, lookX, lookY, { eye });
    }
    // Mara is hidden only while seen from her own eyes on foot.
    const hide = fp && !this.driving;
    if (hide !== this.fpHidden) {
      this.fpHidden = hide;
      if (!this.driving) this.player.model.root.visible = !hide;
    }
  }

  private extraModels: Promise<void> = Promise.resolve();
  private fpEye = new THREE.Vector3();
  private readonly _eye = new THREE.Vector3();
  private fpHidden = false;

  /** Where the driver's (or pilot's) eyes are, in the world. */
  private seatEye(car: Vehicle) {
    const s = car.spec.shape;
    const local = this._eye;
    if (car instanceof Plane) local.set(0.27, 0.6, 0.1); // left seat
    else {
      // India drives on the left: the driver sits on the right (local -X when facing +Z).
      const d = s.detail;
      if (s.twoWheeler) local.set(0, 0.87, 0.02); // astride, over the tank
      else if (d === 'bus' || d === 'truck') local.set(-s.halfWidth * 0.55, s.halfHeight * 1.05, s.halfLength * 0.78);
      else if (d === 'auto' || d === 'erick') local.set(0, s.halfHeight * 0.95, s.halfLength * 0.22);
      else if (d === 'tractor') local.set(0, s.halfHeight * 1.4, -s.halfLength * 0.05);
      else local.set(-s.halfWidth * 0.4, s.halfHeight * 0.75, -s.halfLength * 0.1);
    }
    // A real model knows where its driver's eyes are.
    const eye = (car.visual as { eye?: THREE.Vector3 }).eye;
    if (!(car instanceof Plane) && eye) local.copy(eye);
    const root = car.visual.root;
    return local.applyQuaternion(root.quaternion).add(root.position);
  }

  private updateHeadlight() {
    const on = !!this.driving && (this.env.night > 0.35 || this.env.weather === 'fog');
    this.headlight.intensity = on ? 60 : 0;
    if (on && this.driving) {
      const car = this.driving.car;
      this.headlight.position.copy(car.position).addScaledVector(car.forward, 2);
      this.headlight.position.y += 0.3;
      this.headlight.target.position.copy(car.position).addScaledVector(car.forward, 20);
      this.headlight.target.position.y -= 1.5;
      this.headlight.target.updateMatrixWorld();
    }
  }

  private updateHud(dt: number, target: { x: number; z: number } | null) {
    const car = this.driving?.car;
    this.hud.update(dt, {
      cash: this.save.cash,
      stars: this.wanted.stars,
      searching: this.wanted.searching,
      health: this.player.health,
      stamina: this.player.stamina,
      jet: this.driving || !this.player.hasJetpack ? null : this.player.jetFuel,
      vehicle: car ? { speedKmh: Math.abs(car.speed) * 3.6, gear: car.speed < -0.5 ? -1 : car.gear, health: car.health, name: car instanceof Plane ? `${car.spec.name} · ${Math.max(0, Math.round(car.altitude))} m` : car.spec.name } : null,
      clock: this.env.clockText,
      weather: this.env.weather,
      bust: this.police.bustProgress,
    });
    const blips: { x: number; z: number; kind: 'objective' | 'police' | 'car' | 'job' | 'home' | 'poi' | 'waypoint' }[] = [];
    if (target) blips.push({ x: target.x, z: target.z, kind: this.runner.active ? 'objective' : 'job' });
    // Directions: to the player's own waypoint if there is one, else to the objective.
    const me = this.playerPos();
    if (this.waypoint && Math.hypot(this.waypoint.x - me.x, this.waypoint.z - me.z) < 18) {
      this.waypoint = null;
      this.hud.toast('📍 You have arrived', 'good');
    }
    if (this.waypoint) blips.push({ x: this.waypoint.x, z: this.waypoint.z, kind: 'waypoint' });
    const dest = this.interiors.current ? null : this.waypoint ?? target;
    this.nav.update(dt, me.x, me.z, dest);
    const far = dest && Math.hypot(dest.x - me.x, dest.z - me.z) > 35;
    this.hud.setNav(far ? this.nav.step : null, this.waypoint ? 'Waypoint' : this.runner.active ? 'Objective' : 'Job');
    this.hud.minimap.route = far ? this.nav.route : null;
    for (const u of this.police.units) blips.push({ x: u.car.position.x, z: u.car.position.z, kind: 'police' });
    const courier = this.storyCars.get('courier');
    if (courier && this.driving !== courier) blips.push({ x: courier.car.position.x, z: courier.car.position.z, kind: 'car' });
    blips.push({ x: LOCATIONS.apartment.x, z: LOCATIONS.apartment.z, kind: 'home' });
    if (!this.runner.active && !this.jobs.job) blips.push({ x: LOCATIONS.depot.x, z: LOCATIONS.depot.z, kind: 'job' });
    const p = this.playerPos();
    const heading = car ? car.heading : this.player.facing;
    this.hud.minimap.zoom = car ? clamp(1.6 - Math.abs(car.speed) / 60, 0.9, 1.6) : 1.6;
    this.hud.minimap.draw(p.x, p.z, heading, this.rig.lookYaw, blips, this.sessionTime);
  }

  private updateAudio(dt: number) {
    const car = this.driving?.car;
    const p = this.playerPos();
    const sirenDist = this.police.units.reduce((d, u) => (u.car.sirenOn ? Math.min(d, u.car.position.distanceTo(p)) : d), Infinity);
    this.audio.update(dt, {
      engineOn: !!car && car.health > 0,
      rpm: car ? car.rpm : 0,
      throttle: car ? car.throttle : 0,
      siren: sirenDist < 250 ? 1 - sirenDist / 250 : 0,
      horn: this.hornOn,
      rain: this.env.rain,
      nearSea: this.interiors.current ? 0 : clamp((p.z - 150) / 150, 0, 1),
      night: this.env.night,
      inCar: !!car,
    });
  }

  // ------------------------------------------------------------------------------------------
  // Gameplay rules
  // ------------------------------------------------------------------------------------------

  private readonly _fx = new THREE.Vector3();
  private readonly _fx2 = new THREE.Vector3();
  private readonly _camFwd = new THREE.Vector3();
  /** Far from every job spot (where a player inside a building counts as being). */
  private readonly _nowhere = new THREE.Vector3(1e6, 0, 1e6);
  /** Per-frame lists, reused: road vehicles on the ground, and everything AI drivers steer round. */
  private readonly _cars: Vehicle[] = [];
  private readonly _obstacles: { position: THREE.Vector3; dir?: THREE.Vector3 }[] = [];
  private fxTimer = 0;
  /** Tyre smoke when sliding, dust off-road, smoke from a wrecked engine. */
  private vehicleEffects(dt: number) {
    this.fxTimer -= dt;
    if (this.fxTimer > 0) return;
    this.fxTimer = 0.05;
    const focus = this.playerPos();
    for (const m of this.vehicles.cars) {
      const car = m.car;
      if (car.position.distanceToSquared(focus) > 120 * 120) continue;
      const v = car.velocity;
      const fwd = car.forward;
      const lateral = Math.hypot(v.x - fwd.x * car.speed, v.z - fwd.z * car.speed);
      const rightX = fwd.z, rightZ = -fwd.x;
      const rear = this._fx.copy(car.position).addScaledVector(fwd, -1.5);
      rear.y = terrainHeight(rear.x, rear.z) + 0.25;
      const sliding = (lateral > 3.2 && Math.abs(car.speed) > 4) || (car.handbrake > 0 && Math.abs(car.speed) > 6);
      if (sliding) {
        for (const sd of [-0.8, 0.8]) {
          this._fx2.set(rear.x + rightX * sd, rear.y, rear.z + rightZ * sd);
          this.particles.emit('smoke', this._fx2, 1, 0.8, undefined, 0.6);
        }
      }
      if (Math.abs(car.speed) > 7 && !onRoad(car.position.x, car.position.z, 0.5)) {
        this.particles.emit('dust', rear, Math.abs(car.speed) > 15 ? 2 : 1, 1.2, this._fx2.set(-fwd.x * 2, 0.6, -fwd.z * 2), 0.8);
      }
      if (car.health < 25) {
        // Out of the bonnet gaps: wisps at first, a thick dark column once it is nearly dead.
        const hood = this._fx2.copy(car.position).addScaledVector(fwd, 1.3);
        hood.y += 0.55;
        const n = car.health < 8 ? 2 : 1;
        this.particles.emit('engine', hood, n, 1.0, this._fx.set(-v.x * 0.15, 1.2, -v.z * 0.15), 0.35);
      }
    }
  }

  private stepTimer = 0;
  /** Footsteps paced by speed, plus jump and landing sounds. */
  private footstepSounds(dt: number, wasGrounded: boolean, fallSpeed: number, jumpPressed: boolean) {
    const p = this.player;
    if (jumpPressed && wasGrounded && !p.grounded) this.audio.jump();
    if (!wasGrounded && p.grounded && fallSpeed > 3) {
      this.audio.land(fallSpeed);
      this._fx.copy(p.position);
      this._fx.y -= 0.85;
      this.particles.emit('dust', this._fx, 4 + fallSpeed * 0.5, 1.6, undefined, 1);
      this.rig.addTrauma(clamp((fallSpeed - 6) / 20, 0, 0.4));
    }
    const v = Math.hypot(p.velocity.x, p.velocity.z);
    if (!p.grounded || v < 0.6 || p.inWater) { this.stepTimer = 0.15; return; }
    this.stepTimer -= dt;
    if (this.stepTimer <= 0) {
      this.stepTimer = clamp(0.95 / Math.sqrt(v), 0.26, 0.6);
      this.audio.footstep(null, v > 4 ? 0.45 : 0.28);
    }
  }

  private handleImpacts() {
    this.checkRiderThrown();
    for (const m of this.vehicles.cars) {
      const car = m.car;
      if (car.impact < 5.5) continue;
      if (car.position.distanceTo(this.playerPos()) < 90) {
        // Sparks and grit thrown back from the point of contact.
        const at = this._fx.copy(car.position).addScaledVector(car.forward, car.speed >= 0 ? 1.9 : -1.9);
        at.y -= 0.1;
        const back = this._fx2.copy(car.velocity).multiplyScalar(-0.15);
        back.y = 1.2;
        this.particles.emit('spark', at, 10 + car.impact * 2.5, 4 + car.impact * 0.5, back, 1.2);
        this.particles.emit('dust', at, 4 + car.impact * 0.4, 1.5, undefined, 1);
        if (car.impact > 12) this.particles.emit('debris', at, 6, 5, back, 1);
      }
      if (car.isPlayerCar) {
        this.rig.addTrauma(clamp(car.impact / 25, 0.15, 0.8));
        this.audio.crash(car.impact, car.position);
        this.jobs.impact(car.impact);
        this.peds.scare(car.position, 25);
        // What did we hit? Check nearby vehicles.
        for (const o of this.vehicles.cars) {
          if (o === m || o.car.position.distanceTo(car.position) > 7) continue;
          if (o.role === 'police') this.wanted.add(30, 'Rammed a police car', 'ram', 3);
          else if ((o.role === 'traffic' || o.role === 'wreck') && car.impact > 9) this.wanted.add(6, 'Reckless driving', 'crash', 5);
        }
        if (car.health <= 0) this.hud.toast('The engine is dead. Find another ride.', 'warn');
      } else if (car.position.distanceTo(this.playerPos()) < 60) {
        this.audio.crash(car.impact * 0.7, car.position);
      }
    }
  }

  /**
   * Riding a two-wheeler, a hard enough knock (or the machine going down) throws Mara off. She
   * flies on with whichever is greater, the speed she had or the speed the bike was hit to, lifted
   * a little, and lands hurt; the bike tumbles on by itself.
   */
  private checkRiderThrown() {
    const car = this.driving?.car;
    if (!(car instanceof Car) || !car.twoWheeler) return;
    if (car.impact < RIDER_THROW_DV && car.upY > 0.45) return;
    const pre = car.velocityBefore, post = car.velocity;
    const v = this._thrown.copy(pre.lengthSq() > post.lengthSq() ? pre : post);
    const hs = Math.hypot(v.x, v.z);
    if (hs > 22) { v.x *= 22 / hs; v.z *= 22 / hs; }
    v.y = Math.max(0, v.y) + Math.min(7, 2.5 + 0.12 * Math.min(hs, 22));
    const hit = car.impact;
    this.exitVehicle(true, v);
    this.player.damage(clamp(hit * 2.2, 5, 60));
    this.rig.addTrauma(0.7);
    this.audio.thud();
    this.hud.toast('Thrown off the bike!', 'warn');
  }
  private readonly _thrown = new THREE.Vector3();

  /** The vehicle being driven, for the physics debug panel. */
  private debugVehicleLine() {
    const car = this.driving?.car;
    if (!car) return '';
    const v = car.velocity;
    const extra = car instanceof Car ? `  up ${car.upY.toFixed(2)}${car.tumbling ? ' TUMBLING' : ''}  impact ${car.impact.toFixed(1)}` : '';
    return `driving ${car.spec.kind} ${car.spec.mass} kg  v ${v.x.toFixed(1)} ${v.y.toFixed(1)} ${v.z.toFixed(1)} m/s${extra}`;
  }

  private checkPlayerHitByCars() {
    const p = this.player.position;
    for (const m of this.vehicles.cars) {
      const car = m.car;
      const v = Math.abs(car.speed);
      if (v < 4.5) continue;
      const rx = p.x - car.position.x, ry = p.y - car.position.y, rz = p.z - car.position.z;
      if (Math.abs(ry) > 2.2) continue;
      const fz = rx * car.forward.x + ry * car.forward.y + rz * car.forward.z;
      const fx = rx * car.forward.z - rz * car.forward.x;
      const s = car.spec.shape;
      if (Math.abs(fz) < s.halfLength + 0.4 && Math.abs(fx) < s.halfWidth + 0.4 && this.player.knockdown <= 0) {
        // A shove and a stumble: horizontal push capped, small hop (was up to ~15 m/s sideways + 8 up).
        const push = this._fx.copy(car.velocity).setY(0).multiplyScalar(0.45);
        if (push.length() > 7) push.setLength(7);
        push.y = 2 + Math.min(v, 20) * 0.06;
        this.player.knockBack(push, 1.8);
        this.player.damage(8 + v * 2.2);
        this.rig.addTrauma(0.6);
        this.audio.thud();
      }
    }
  }

  private handleWater(dt: number) {
    if (!this.driving) return;
    const car = this.driving.car;
    if (car.position.y < SEA_LEVEL - 0.4) {
      this.carSinkTimer += dt;
      if (this.carSinkTimer === dt) this.audio.splash();
      if (this.carSinkTimer > 1.5) {
        this.carSinkTimer = 0;
        car.health = 0;
        this.exitVehicle(true);
        this.rescueFromWater('The car sank. Mara swam back to the quay.');
      }
    } else {
      this.carSinkTimer = 0;
      if (!isWater(car.position.x, car.position.z) && Math.abs(car.speed) < 20 && !car.upsideDown) {
        this.player.lastSafe.copy(car.position);
        this.player.lastSafe.y += 0.5;
      }
    }
  }

  private rescueFromWater(msg: string) {
    this.flashFade();
    const s = this.player.lastSafe;
    this.player.teleport(new THREE.Vector3(s.x, this.groundY(s.x, s.z) + 0.2, s.z));
    this.hud.toast(msg, 'info');
  }

  private onBusted() {
    this.save.stats.busted++;
    this.audio.fail();
    const fine = Math.max(50, Math.round(this.save.cash * 0.1));
    this.hud.big('BUSTED', `Bail cost you ${formatMoney(fine)}.`, 'busted', 3);
    this.save.cash = Math.max(0, this.save.cash - fine);
    if (this.runner.active) {
      this.runner.fail('Mara spent the afternoon in a holding cell.');
      return;
    }
    this.respawnAt('policeHQ');
  }

  private onDowned() {
    this.audio.fail();
    const bill = Math.min(this.save.cash, 100);
    this.save.cash -= bill;
    this.hud.big('DOWN AND OUT', `Vale General patched you up. Bill: ${formatMoney(bill)}.`, 'down', 3);
    if (this.runner.active) {
      this.player.health = 100;
      this.runner.fail('Mara was taken to Vale General.');
      return;
    }
    this.respawnAt('hospital');
  }

  private respawnAt(locId: string) {
    const loc = LOCATIONS[locId];
    this.fading = true;
    this.hud.fade(true);
    setTimeout(() => {
      if (this.driving) this.exitVehicle(true);
      this.wanted.clear();
      this.police.despawnAll();
      this.player.health = 100;
      this.player.knockdown = 0;
      this.player.teleport(new THREE.Vector3(loc.x, this.groundY(loc.x, loc.z) + 0.1, loc.z), loc.heading ?? 0);
      this.rig.snapBehind(loc.heading ?? 0);
      this.hud.fade(false);
      this.fading = false;
    }, 1500);
  }

  private updateJobs(dt: number) {
    const j = this.jobs.job;
    if (!j) {
      this.hud.setObjective(null);
      // Walk-up job board at the depot.
      if (!this.driving && !this.interiors.current && Math.hypot(this.player.position.x - LOCATIONS.depot.x, this.player.position.z - LOCATIONS.depot.z) < 4 && this.wanted.stars === 0) {
        this.hud.prompt('Take a courier job', this.input.lastDevice === 'gamepad' ? 'Y' : 'E');
        if (this.input.pressed('interact')) {
          const nj = this.jobs.start(this.playerPos());
          this.hud.toast(`New job: pick up at ${nj.from.name}`, 'info');
          this.audio.confirm();
        }
      }
      if (this.markers.active && !this.carMarkerTag) this.markers.hide();
      return;
    }
    const target = this.jobs.target!;
    if (!this.markers.active || this.markers.target.x !== target.x || this.markers.target.z !== target.z) this.markers.show(target.x, this.groundY(target.x, target.z), target.z);
    const left = j.stage === 'deliver' ? Math.max(0, j.par - j.elapsed) : null;
    this.hud.setObjective(j.stage === 'pickup' ? `Courier job: pick up at ${j.from.name}` : `Courier job: deliver to ${j.to.name}${j.damage > 0.05 ? ` (parcel ${Math.round((1 - j.damage) * 100)}%)` : ''}`, left);
    // Inside a building the player is nowhere near a pickup or drop (the room is underground).
    const r = this.jobs.update(dt, this.interiors.current ? this._nowhere : this.playerPos());
    if (r === 'picked') {
      this.audio.confirm();
      this.hud.toast(`Parcel collected. Beat ${Math.round(j.par)}s for a bonus.`, 'info');
    } else if (r) {
      this.save.stats.deliveries++;
      this.markers.hide();
      this.addCash(r.pay + r.bonus - r.penalty, `Delivery${r.bonus ? ' + speed bonus' : ''}${r.penalty ? ' − damage' : ''}`);
      this.audio.objective();
    }
  }

  // ------------------------------------------------------------------------------------------
  // QA hooks (enabled with ?qa=1)
  // ------------------------------------------------------------------------------------------

  debugState() {
    const p = this.playerPos();
    const inside = this.interiors.current?.id ?? null;
    return {
      state: this.state,
      fps: Math.round(this.fps),
      simMs: +this.simMs.toFixed(1),
      renderMs: +this.renderMs.toFixed(1),
      drawCalls: this.frameCalls,
      triangles: this.frameTriangles,
      preset: this.settings.graphics.preset,
      qualityDrop: this.governor.level,
      player: { x: +p.x.toFixed(1), y: +p.y.toFixed(2), z: +p.z.toFixed(2) },
      driving: this.driving ? { tag: this.driving.car.tag, speed: +this.driving.car.speed.toFixed(2), health: Math.round(this.driving.car.health) } : null,
      onGround: this.player.grounded,
      health: Math.round(this.player.health),
      stars: this.wanted.stars,
      cash: this.save.cash,
      chapterActive: this.runner.active,
      runner: this.runner.debug,
      objective: (document.querySelector('.tracker-text') as HTMLElement | null)?.textContent ?? null,
      dialogue: this.dialogue.active,
      flags: { ...this.save.flags },
      completed: [...this.save.completed],
      hour: +this.env.hour.toFixed(2),
      weather: this.env.weather,
      cars: this.vehicles.cars.length,
      police: this.police.units.length,
      peds: this.peds.peds.length,
      streetTraffic: this.flow.count,
      prompt: (document.querySelector('.prompt:not(.hidden)') as HTMLElement | null)?.textContent ?? null,
      inside,
    };
  }
  /** QA: a row of random people (own faces, builds, hair and headwear) in front of Mara, facing her. */
  debugLineup(n = 8, seed = 1) {
    let x = seed * 9301 + 49297;
    const r = () => ((x = (x * 9301 + 49297) % 233280) / 233280);
    const f = new THREE.Vector3();
    this.camera.getWorldDirection(f);
    f.y = 0;
    f.normalize();
    const p = this.camera.position.clone();
    p.y = this.player.position.y;
    const side = new THREE.Vector3(f.z, 0, -f.x);
    for (let i = 0; i < n; i++) {
      const body = i % 2 ? 'woman' : 'man';
      const h = new Humanoid({ body, skin: 0x8d5524, top: [0xf4f4f0, 0x1f618d, 0xc0392b, 0x16a085][i % 4], bottom: [0x2c3e50, 0xf5f5f5, 0x5b2c6f][i % 3], hair: 0 });
      h.plainClothes();
      h.setPersona(randomPersona(body, r));
      const at = p.clone().addScaledVector(f, 2.3).addScaledVector(side, (i - (n - 1) / 2) * 0.62);
      h.root.position.set(at.x, p.y, at.z);
      h.root.rotation.y = Math.atan2(-f.x, -f.z);
      this.scene.add(h.root);
      h.update(0.016);
    }
  }

  /** QA: how many crowd looks have streamed in (of how many). */
  get crowdLoaded() {
    return crowdSettled() ? `${crowdReady().length}/${crowdReady().length}` : `${crowdReady().length}/${CROWD.length}+`;
  }
  private debugPeople: Humanoid[] = [];
  /**
   * QA: the crowd looks in a row `dist` m in front of the camera, facing it, kept animating
   * (`speed01` 0 = idle, 0.15 = walk on the spot) with their stoles simulated.
   */
  debugCrowdLineup(ids?: string[], dist = 2.6, speed01 = 0, gap = 0.7) {
    for (const h of this.debugPeople) h.dispose();
    this.debugPeople = [];
    const list = (ids ?? CROWD.filter((c) => !c.story).map((c) => c.id)).filter((id) => crowdReady().some((c) => c.id === id)) as CrowdId[];
    const f = new THREE.Vector3();
    this.camera.getWorldDirection(f);
    f.y = 0;
    f.normalize();
    const p = this.camera.position.clone();
    p.y = this.player.position.y;
    const side = new THREE.Vector3(f.z, 0, -f.x);
    list.forEach((id, i) => {
      const h = new Humanoid({ body: id, skin: 0, top: 0, bottom: 0, hair: 0 });
      const info = CROWD.find((c) => c.id === id)!;
      if (info.stole) {
        const st = stolesOf(info.stole);
        h.setStole(st[i % st.length]);
      }
      h.clothLevel = 2;
      const at = p.clone().addScaledVector(f, dist).addScaledVector(side, (i - (list.length - 1) / 2) * gap);
      h.root.position.set(at.x, p.y, at.z);
      h.root.rotation.y = Math.atan2(-f.x, -f.z);
      h.speed01 = speed01;
      this.scene.add(h.root);
      this.debugPeople.push(h);
    });
    return list.length;
  }

  /** QA: spawn a drivable vehicle next to Mara as the cheat does; returns its name. */
  debugSpawnCar(kind: CarKind | 'random' = 'random') {
    return this.cheatHost().spawnCar(kind as 'random');
  }
  /** QA: put Mara behind the wheel of the nearest parked vehicle. */
  /** QA: put the player into the nearest aircraft, engine running. */
  debugFlyNearestPlane() {
    this.ensurePlanes();
    const p = this.playerPos();
    const m = this.vehicles.planes().sort((a, b) => a.car.position.distanceTo(p) - b.car.position.distanceTo(p))[0];
    if (m) this.enterVehicle(m);
    return m?.car.spec.name;
  }

  debugDriveNearest() {
    const p = this.playerPos();
    const m = this.vehicles.cars.filter((c) => c.role === 'parked').sort((a, b) => a.car.position.distanceTo(p) - b.car.position.distanceTo(p))[0];
    if (m) this.enterVehicle(m);
    return m?.car.spec.name;
  }

  // ---- QA: vehicles and crashes --------------------------------------------------------------

  private debugCars = new Map<number, ManagedRoadCar>();
  private debugNext = 1;

  /** QA: a road vehicle at exactly (x, z) facing `heading`, already moving at `speed` m/s. Returns its id. */
  debugSpawnVehicle(kind: CarKind, x: number, z: number, heading: number, speed = 0) {
    const m = this.vehicles.spawn(kind, new THREE.Vector3(x, this.groundY(x, z) + 1, z), heading, 'parked');
    m.car.occupied = false;
    if (speed) m.car.setMotion(new THREE.Vector3(Math.sin(heading) * speed, 0, Math.cos(heading) * speed));
    const id = this.debugNext++;
    this.debugCars.set(id, m);
    return id;
  }

  /** QA: where a spawned vehicle is and how it is moving. */
  debugVehicleState(id: number) {
    const m = this.debugCars.get(id);
    if (!m || m.car.removed) return null;
    const c = m.car;
    const r = (v: number) => +v.toFixed(3);
    return {
      kind: c.spec.kind, mass: c.spec.mass,
      x: r(c.position.x), y: r(c.position.y), z: r(c.position.z),
      vx: r(c.velocity.x), vy: r(c.velocity.y), vz: r(c.velocity.z),
      speed: r(c.speed), upY: r(c.upY), tumbling: c.tumbling, health: Math.round(c.health),
      ground: r(this.groundY(c.position.x, c.position.z)), occupied: c.occupied,
      player: this.driving === m,
    };
  }

  /** QA: driver inputs for a spawned vehicle, held until changed (with someone aboard, it holds its brake at rest). */
  debugControl(id: number, throttle: number, brake = 0, steer = 0, handbrake = 0) {
    const m = this.debugCars.get(id);
    if (!m || m.car.removed) return false;
    Object.assign(m.car, { throttle, brake, steer, handbrake, occupied: true });
    return true;
  }

  /** QA: ride or drive a spawned vehicle as the player. */
  debugBoard(id: number) {
    const m = this.debugCars.get(id);
    if (!m || m.car.removed) return false;
    if (this.driving) this.exitVehicle(true);
    this.enterVehicle(m);
    return true;
  }

  /**
   * QA: advance the physics `n` fixed steps right now, exactly as the game loop does (inputs,
   * solver, crashes, impacts; the player is thrown off a bike as in play). Nothing is drawn meanwhile.
   */
  debugStepPhysics(n: number) {
    for (let i = 0; i < n; i++) this.physicsStep();
    for (const m of this.vehicles.cars) m.car.interpolate(1);
  }

  /** QA: empty streets: street traffic, ambient cars, wrecks and the crowd go (and stay away). */
  debugClearStreets() {
    this.cheatFlags.emptyStreets = true;
    this.applyDensity();
    this.flow.clear();
    for (const m of [...this.vehicles.cars]) if (m.role === 'traffic' || m.role === 'wreck') this.vehicles.remove(m);
  }

  /** QA: a street-traffic stand-in (kinematic, as near the player) held at (x, z). */
  debugPinTraffic(kind: 'scooter' | 'pillion' | 'auto' | 'erick' | 'hatch' | 'bus' | 'truck' | 'tractor', x: number, z: number, yaw: number) {
    return this.flow.debugPin(kind, x, z, yaw);
  }

  /** QA: physics vehicles that are wrecks (street traffic swapped in after a hit), with their state. */
  debugWrecks() {
    return this.vehicles.cars.filter((m) => m.role === 'wreck').map((m) => {
      const c = m.car as Car;
      return { kind: c.spec.kind, x: +c.position.x.toFixed(2), y: +c.position.y.toFixed(2), z: +c.position.z.toFixed(2), vx: +c.velocity.x.toFixed(2), vy: +c.velocity.y.toFixed(2), vz: +c.velocity.z.toFixed(2), upY: +c.upY.toFixed(2), tumbling: c.tumbling, occupied: c.occupied };
    });
  }

  /** QA: people currently ragdolled (knocked down or thrown). */
  get debugRagdolls() {
    return this.peds.peds.filter((p) => p.state === 'ragdoll').length;
  }

  /** QA: detailed traffic models parked in a row `dist` metres in front of the camera. */
  /** The shared world uniforms (QA: wetness, lamp reflections...). */
  readonly worldUniforms = worldUniforms;

  debugVehicles(kinds?: string[], dist = 9, seed = 1) {
    const f = new THREE.Vector3();
    this.camera.getWorldDirection(f);
    f.y = 0;
    f.normalize();
    const at = this.camera.position.clone().addScaledVector(f, dist);
    return this.flow.showcase(at, f, kinds, seed).children.length;
  }

  /** Interior ids with their outside door step and inside origin. */
  debugInteriors() {
    return Object.values(INTERIORS).map((d) => ({ id: d.id, name: d.name, step: doorStep(d), spawn: this.interiors.spawnInside(d).pos, exit: interiorPoint(d.id, 0, 0.6) }));
  }
  /** Walk in through a building's front door (QA). */
  debugEnterInterior(id: string) {
    this.enterInterior(INTERIORS[id]);
  }

  /** Story locations and chapter interaction spots (QA only). */
  debugLocations() {
    return { ...LOCATIONS, ...chapter1Spots(), ...chapter2Spots(), ...chapter3Spots() };
  }

  /** Jump straight into a chapter, as if the earlier ones were done (QA only). */
  debugStartChapter(n: number, flags: Record<string, string> = {}) {
    this.runner.stop();
    for (let i = 1; i < n; i++) if (!this.save.completed.includes(i)) this.save.completed.push(i);
    Object.assign(this.flags, flags);
    this.startChapter(n, null);
  }

  /** A story car's position (QA only). */
  debugStoryCar(tag: string) {
    const m = this.storyCars.get(tag);
    if (!m || m.car.removed) return null;
    return { x: m.car.position.x, z: m.car.position.z, heading: m.car.heading, speed: m.car.speed, arrived: !!m.driver?.arrived };
  }

  /** QA only: move a route-driving story car to near the end of its route. */
  debugSkipRoute(tag: string) {
    const m = this.storyCars.get(tag);
    if (!m?.driver) return null;
    const w = m.driver.skipRoute();
    m.car.teleport(new THREE.Vector3(w.x, this.groundY(w.x, w.z) + 1, w.z), w.heading);
    // Bring the player along (35 m behind), or a tail objective would rightly count it as lost.
    const bx = w.x - Math.sin(w.heading) * 35, bz = w.z - Math.cos(w.heading) * 35;
    this.debugTeleport(bx, bz, w.heading);
    return w;
  }

  /** Teleport the player (or their car) for automated tests. */
  debugTeleport(x: number, z: number, heading = 0) {
    // Inside the room Mara is in, stay on its floor.
    const room = this.interiors.current && this.interiors.containing(new THREE.Vector3(x, INTERIOR_FLOOR_Y, z));
    const y = room === this.interiors.current && room ? INTERIOR_FLOOR_Y : this.groundY(x, z);
    if (this.driving) this.driving.car.teleport(new THREE.Vector3(x, y + 1, z), heading);
    else this.player.teleport(new THREE.Vector3(x, y + 0.1, z), heading);
    this.rig.snapBehind(heading);
  }
}

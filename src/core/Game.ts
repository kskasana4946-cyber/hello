import * as THREE from 'three';
import { PoliceForce } from '../ai/Police';
import { Pedestrians } from '../ai/Pedestrians';
import { RoadGraph } from '../ai/RoadGraph';
import { VehicleManager, type ManagedCar } from '../ai/Traffic';
import { AudioEngine } from '../audio/AudioEngine';
import { CameraRig } from '../camera/CameraRig';
import { CourierJobs } from '../gameplay/CourierJobs';
import { Wanted } from '../gameplay/Wanted';
import { Input } from '../input/Input';
import { TouchControls } from '../input/TouchControls';
import { Physics } from '../physics/Physics';
import { Player } from '../player/Player';
import type { HumanoidLook } from '../player/Humanoid';
import { CAMPAIGN, ENDINGS } from '../story/Campaign';
import { MissionRunner, type RunnerUI } from '../story/MissionRunner';
import type { CheckpointSpawn, Line, StoryHost } from '../story/types';
import { Dialogue } from '../ui/Dialogue';
import { HUD } from '../ui/HUD';
import { Menus, type Settings } from '../ui/Menus';
import { Phone, type PhoneHost } from '../ui/Phone';
import type { CarKind } from '../vehicles/Car';
import { buildCity, type CityHandles } from '../world/CityBuilder';
import { LOCATIONS, PLAYER_START, SEA_LEVEL, isWater, terrainHeight } from '../world/CityLayout';
import { Environment } from '../world/Environment';
import { Markers } from '../world/Markers';
import { buildTerrain } from '../world/Terrain';
import { EventBus } from './EventBus';
import { clamp, formatMoney } from './math';
import { SaveSystem, newSave, type SaveData } from './SaveSystem';

type GameState = 'title' | 'playing' | 'paused' | 'complete';

const DEFAULT_SETTINGS: Settings = { volume: 0.8, quality: 'high', invertY: false, sensitivity: 1 };

/**
 * Owns every system and runs the frame loop. Also implements the narrow interfaces that story
 * scripts (StoryHost), the mission runner (RunnerUI) and the phone (PhoneHost) are allowed to use.
 */
export class Game implements StoryHost {
  readonly events = new EventBus();
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 2200);
  readonly renderer: THREE.WebGLRenderer;
  readonly input: Input;
  readonly touch: TouchControls;
  readonly rig: CameraRig;
  readonly env: Environment;
  readonly player: Player;
  readonly vehicles: VehicleManager;
  readonly police: PoliceForce;
  readonly peds: Pedestrians;
  readonly wanted: Wanted;
  readonly audio = new AudioEngine();
  readonly hud: HUD;
  readonly dialogue: Dialogue;
  readonly phone: Phone;
  readonly menus: Menus;
  readonly markers: Markers;
  readonly runner: MissionRunner;
  readonly jobs = new CourierJobs();
  private city: CityHandles;

  state: GameState = 'title';
  save: SaveData = newSave();
  settings: Settings;
  /** Car the player is driving, if any. */
  driving: ManagedCar | null = null;
  private storyCars = new Map<string, ManagedCar>();
  private carMarkerTag: string | null = null;
  private objectivePos: { x: number; z: number } | null = null;
  private fading = false;
  private titleAngle = 0;
  private lastTime = performance.now();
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

  // StoryHost data.
  get flags() {
    return this.save.flags;
  }
  get alignment() {
    return this.save.alignment;
  }

  static async create(canvas: HTMLCanvasElement, uiRoot: HTMLElement, progress: (msg: string, f: number) => void) {
    progress('Starting physics engine…', 0.1);
    const physics = await Physics.create();
    progress('Building Harbor Vale…', 0.35);
    await new Promise((r) => setTimeout(r, 0));
    const game = new Game(canvas, uiRoot, physics, progress);
    progress('Ready', 1);
    return game;
  }

  private constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement, readonly physics: Physics, progress: (msg: string, f: number) => void) {
    this.settings = SaveSystem.loadSettings(DEFAULT_SETTINGS);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.applyQuality();

    buildTerrain(this.scene, physics);
    progress('Paving roads and raising towers…', 0.55);
    this.city = buildCity(this.scene, physics);
    this.env = new Environment(this.scene, this.renderer, this.city);
    physics.system.OptimizeBroadPhase();
    progress('Waking up the city…', 0.8);

    this.input = new Input(canvas);
    this.input.mouseSensitivity = 0.0022 * this.settings.sensitivity;
    this.input.invertY = this.settings.invertY;
    this.touch = new TouchControls(this.input, uiRoot);
    this.rig = new CameraRig(this.camera, physics);
    this.markers = new Markers(this.scene);

    const start = new THREE.Vector3(PLAYER_START.x, terrainHeight(PLAYER_START.x, PLAYER_START.z) + 0.1, PLAYER_START.z);
    this.player = new Player(physics, this.scene, start);
    this.player.visible = false;
    this.vehicles = new VehicleManager(physics, this.scene, new RoadGraph());
    this.police = new PoliceForce(this.vehicles, physics);
    this.peds = new Pedestrians(physics, this.scene);
    this.wanted = new Wanted(this.events);

    this.hud = new HUD(uiRoot);
    this.dialogue = new Dialogue(uiRoot);
    this.dialogue.onSound = (k) => (k === 'choose' ? this.audio.confirm() : this.audio.ui());
    this.phone = new Phone(uiRoot, this.phoneHost());
    this.phone.onSound = () => this.audio.ui();
    this.phone.onClose = () => this.updatePointerPolicy();
    this.menus = new Menus(uiRoot);
    this.menus.onSound = () => this.audio.ui();
    this.runner = new MissionRunner(this, this.runnerUI());

    this.headlight = new THREE.SpotLight(0xfff1d0, 0, 70, 0.55, 0.6, 1.2);
    this.headlight.castShadow = false;
    this.scene.add(this.headlight, this.headlight.target);

    this.wireEvents();
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && this.state === 'playing' && !this.expectingUnlock && !this.phone.open && !this.dialogueNeedsPointer()) {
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

  private applyQuality() {
    const high = this.settings.quality === 'high';
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, high ? 1.75 : 1));
    this.renderer.shadowMap.enabled = high;
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) m.needsUpdate = true;
    });
    if (this.vehicles) this.vehicles.trafficTarget = high ? 9 : 5;
    if (this.peds) this.peds.target = high ? 26 : 14;
  }

  private resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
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
    const uiOpen = this.menus.open || this.phone.open || this.state !== 'playing';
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
      onSettings: (s) => this.applySettings(s),
    });
  }

  private applySettings(s: Settings) {
    const qualityChanged = s.quality !== this.settings.quality;
    this.settings = { ...s };
    SaveSystem.writeSettings(this.settings);
    this.audio.setVolume(s.volume);
    this.input.mouseSensitivity = 0.0022 * s.sensitivity;
    this.input.invertY = s.invertY;
    if (qualityChanged) this.applyQuality();
  }

  private beginPlay() {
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

  private resetWorld() {
    if (this.driving) this.exitVehicle(true);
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
    else this.enterFreeRoam();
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
      onSettings: (s) => this.applySettings(s),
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
      const rel = p.clone().sub(car.position);
      const lz = rel.dot(car.forward);
      const lx = rel.x * car.forward.z - rel.z * car.forward.x;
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
    else if (m.role === 'traffic' && witnesses) this.wanted.add(15, 'Car theft witnessed');
    else if (m.role === 'traffic') this.hud.toast('Nobody saw that.', 'info');
    if (m.driver) m.driver = null;
    // The previous non-story car the player left behind may now be cleaned up.
    for (const other of this.vehicles.cars) if (other.role === 'player' && other !== m && !this.isStoryCar(other)) other.role = 'traffic';
    // A stolen cruiser stops being a police unit (otherwise it would chase / arrest its own driver).
    m.role = this.isStoryCar(m) ? 'parked' : 'player';
    car.sirenOn = false;
    car.occupied = true;
    car.isPlayerCar = true;
    this.driving = m;
    this.player.visible = false;
    this.player.park();
    this.rig.mode = 'vehicle';
    this.rig.snapBehind(car.heading);
    this.audio.door();
    this.events.emit('vehicleEntered', { police: car.isPolice });
  }

  private isStoryCar(m: ManagedCar) {
    for (const v of this.storyCars.values()) if (v === m) return true;
    return false;
  }

  private exitVehicle(force = false) {
    const m = this.driving;
    if (!m) return;
    const car = m.car;
    if (!force && Math.abs(car.speed) > 9) {
      this.hud.toast('Slow down to get out', 'info');
      return;
    }
    const left = new THREE.Vector3(1, 0, 0).applyQuaternion(car.quaternion);
    left.y = 0;
    left.normalize();
    let spot: THREE.Vector3 | null = null;
    for (const side of [1, -1]) {
      const from = car.position.clone().add(new THREE.Vector3(0, 0.6, 0));
      const dir = left.clone().multiplyScalar(side);
      const reach = car.spec.shape.halfWidth + 1.1;
      if (!this.physics.raycast(from, dir, reach, false)) {
        spot = from.addScaledVector(dir, reach);
        break;
      }
    }
    if (!spot) spot = car.position.clone().add(new THREE.Vector3(0, 2, 0));
    spot.y = Math.max(spot.y, this.groundY(spot.x, spot.z) + 0.05);
    this.player.teleport(spot, car.heading);
    this.player.visible = true;
    car.occupied = false;
    car.isPlayerCar = false;
    car.throttle = car.brake = car.steer = 0;
    car.handbrake = 1;
    car.sirenOn = false;
    this.driving = null;
    this.rig.mode = 'foot';
    this.audio.door();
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
  setNpc(id: string, x: number, z: number, heading: number, look: HumanoidLook) {
    this.markers.setNpc(id, new THREE.Vector3(x, this.groundY(x, z), z), heading, look);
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
    const choice = this.flags.c1;
    const summary =
      choice === 'deal' ? 'You handed the case to Silas Crane and walked away $500 richer. The cannery raid was no accident.'
        : choice === 'open' ? 'You opened the case. Council seals, shipping ledgers, and now a target on your back.'
          : 'You kept the case out of Silas Crane\'s hands. It sits in the depot\'s back office, waiting.';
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
        next: `Next: Chapter ${n + 1}, “${CAMPAIGN[n].title}” — ${CAMPAIGN[n].synopsis}<br><b>Not in this build yet.</b> Courier jobs are open on your phone (Tab).`,
        onContinue: () => {
          this.menus.hide();
          this.state = 'playing';
          this.updatePointerPolicy();
          this.enterFreeRoam();
        },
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
        this.objectivePos = pos;
        this.carMarkerTag = null;
        if (pos) this.markers.show(pos.x, this.groundY(pos.x, pos.z), pos.z);
        else this.markers.hide();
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
    this.player.teleport(new THREE.Vector3(spawn.x, this.groundY(spawn.x, spawn.z) + 0.1, spawn.z), spawn.heading);
    this.player.carrying = !!spawn.carrying;
    this.rig.snapBehind(spawn.heading);
    if (spawn.inCar && spawn.car) {
      const m = this.storyCars.get(spawn.car.tag);
      if (m) this.enterVehicle(m);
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

  private phoneHost(): PhoneHost {
    return {
      chapters: () => CAMPAIGN.map((c) => ({
        n: c.number, title: c.title, act: c.act,
        status: this.save.completed.includes(c.number) ? 'done' : c.number === this.save.chapter && c.playable ? 'current' : c.playable ? 'locked' : 'coming',
      })),
      storyStatus: () => {
        if (this.runner.active) return `Chapter ${this.save.chapter}: ${CAMPAIGN[this.save.chapter - 1].title}`;
        return this.save.completed.length ? 'Chapter 2 arrives in a later build' : 'No active chapter';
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
      const dt = Math.min(0.05, (now - this.lastTime) / 1000);
      this.lastTime = now;
      this.frame(dt);
    };
    requestAnimationFrame(loop);
  }

  frame(dt: number) {
    this.input.update();
    this.frameCount++;
    const now = performance.now();
    if (now - this.fpsAccum > 1000) {
      this.fps = (this.frameCount * 1000) / (now - this.fpsAccum);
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
      this.renderer.render(this.scene, this.camera);
      return;
    }
    if (this.state === 'paused' || this.state === 'complete') {
      this.menus.update(this.input);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    // --- Playing ---------------------------------------------------------------------------
    this.sessionTime += dt;
    this.save.stats.playSeconds += dt;
    const input = this.input;
    if (input.pressed('pause') && !this.phone.open) {
      this.pause();
      return;
    }
    if (input.pressed('phone') && !this.dialogue.blocking && !this.phone.open) {
      this.phone.show();
      this.updatePointerPolicy();
    } else this.phone.update(input);
    if (this.dialogue.active) this.dialogue.update(dt, input);

    const locked = this.dialogue.blocking || this.phone.open || this.fading || this.runner.inConversation;
    this.hud.root.classList.toggle('in-dialogue', this.dialogue.blocking);
    this.touch.setContext(!this.phone.open, this.driving ? 'vehicle' : 'foot');

    // Player control.
    let prompt: string | null = null;
    if (this.driving) {
      const car = this.driving.car;
      if (locked) {
        car.throttle = 0; car.brake = 1; car.steer = 0; car.handbrake = 1;
      } else {
        car.throttle = input.throttle;
        car.brake = input.brake;
        car.steer = input.moveX;
        car.handbrake = input.isDown('handbrake') ? 1 : 0;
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
      this.player.update(dt, mx, my, this.rig.lookYaw, !locked && input.isDown('sprint'), !locked && input.pressed('jump'));
      if (!locked) {
        if (this.runner.interactPrompt) {
          prompt = this.runner.interactPrompt;
          if (input.pressed('interact')) this.runner.requestInteract();
        } else if (this.player.inWater && this.player.waterTime > 2.5) {
          prompt = 'Climb out of the water';
          if (input.pressed('interact')) this.rescueFromWater('Mara hauled herself out of the harbor.');
        } else if (this.player.knockdown <= 0) {
          const near = this.nearestEnterableCar(1.8);
          if (near) {
            prompt = near.car.isPolice ? 'Steal the police cruiser' : near.role === 'traffic' ? `Take the ${near.car.spec.name}` : `Drive the ${near.car.spec.name}`;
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
    const camFwd = new THREE.Vector3();
    this.camera.getWorldDirection(camFwd);
    camFwd.y = 0;
    camFwd.normalize();
    this.vehicles.updateTraffic(dt, focus, camFwd);
    const obstacleList: { position: THREE.Vector3 }[] = [...this.peds.obstacles, ...this.vehicles.cars.map((c) => c.car)];
    if (!this.driving) obstacleList.push(this.player);
    for (const m of this.vehicles.cars) {
      if (!m.driver) continue;
      m.driver.update(dt, obstacleList.filter((o) => o !== m.car));
    }

    for (const m of this.vehicles.cars) {
      m.car.headlightsOn = this.env.night > 0.35 || this.env.weather === 'fog' || this.env.weather === 'rain';
      m.car.prePhysics(dt);
    }
    this.physics.step(dt);
    for (const m of this.vehicles.cars) m.car.postPhysics(dt);

    this.handleImpacts();
    if (!this.driving) this.checkPlayerHitByCars();
    this.handleWater(dt);

    const cars = this.vehicles.cars.map((m) => m.car);
    this.peds.update(dt, focus, cars, (car, speed) => {
      this.rig.addTrauma(car.isPlayerCar ? 0.35 : 0);
      this.audio.thud();
      if (car.isPlayerCar) {
        this.wanted.add(30, 'Hit a pedestrian');
        this.events.emit('pedHit', { speed });
      }
    });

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
    this.lastPos.copy(focus);

    this.updateCamera(dt);
    this.env.update(dt, focus, this.camera);
    this.markers.update(dt, this.camera.position);
    this.updateHeadlight();
    this.updateHud(dt, target);
    this.updateAudio(dt);
    const tRender = performance.now();
    this.simMs = this.simMs * 0.9 + (tRender - now) * 0.1;
    this.renderer.render(this.scene, this.camera);
    this.renderMs = this.renderMs * 0.9 + (performance.now() - tRender) * 0.1;
  }

  private updateCamera(dt: number) {
    const input = this.input;
    const lookX = this.phone.open || this.menus.open ? 0 : input.lookX;
    const lookY = this.phone.open || this.menus.open ? 0 : input.lookY;
    if (this.driving) {
      const car = this.driving.car;
      this.rig.update(dt, car.position, lookX, lookY, { heading: car.heading, speed: car.speed, lookBehind: input.isDown('lookBehind'), reset: input.pressed('cameraReset') });
    } else {
      if (input.pressed('cameraReset')) this.rig.snapBehind(this.player.facing);
      this.rig.update(dt, this.player.position, lookX, lookY);
    }
  }

  private updateHeadlight() {
    const on = !!this.driving && (this.env.night > 0.35 || this.env.weather === 'fog');
    this.headlight.intensity = on ? 60 : 0;
    if (on && this.driving) {
      const car = this.driving.car;
      this.headlight.position.copy(car.position).addScaledVector(car.forward, 2).add(new THREE.Vector3(0, 0.3, 0));
      this.headlight.target.position.copy(car.position).addScaledVector(car.forward, 20).add(new THREE.Vector3(0, -1.5, 0));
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
      vehicle: car ? { speedKmh: Math.abs(car.speed) * 3.6, gear: car.speed < -0.5 ? -1 : car.gear, health: car.health, name: car.spec.name } : null,
      clock: this.env.clockText,
      weather: this.env.weather,
      bust: this.police.bustProgress,
    });
    const blips: { x: number; z: number; kind: 'objective' | 'police' | 'car' | 'job' | 'home' | 'poi' }[] = [];
    if (target) blips.push({ x: target.x, z: target.z, kind: this.runner.active ? 'objective' : 'job' });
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
      nearSea: clamp((p.z - 150) / 150, 0, 1),
    });
  }

  // ------------------------------------------------------------------------------------------
  // Gameplay rules
  // ------------------------------------------------------------------------------------------

  private handleImpacts() {
    for (const m of this.vehicles.cars) {
      const car = m.car;
      if (car.impact < 5.5) continue;
      if (car.isPlayerCar) {
        this.rig.addTrauma(clamp(car.impact / 25, 0.15, 0.8));
        this.audio.crash(car.impact);
        this.jobs.impact(car.impact);
        this.peds.scare(car.position, 25);
        // What did we hit? Check nearby vehicles.
        for (const o of this.vehicles.cars) {
          if (o === m || o.car.position.distanceTo(car.position) > 7) continue;
          if (o.role === 'police') this.wanted.add(30, 'Rammed a police car', 'ram', 3);
          else if (o.role === 'traffic' && car.impact > 9) this.wanted.add(6, 'Reckless driving', 'crash', 5);
        }
        if (car.health <= 0) this.hud.toast('The engine is dead. Find another ride.', 'warn');
      } else if (car.position.distanceTo(this.playerPos()) < 60) {
        this.audio.crash(car.impact * 0.5);
      }
    }
  }

  private checkPlayerHitByCars() {
    const p = this.player.position;
    for (const m of this.vehicles.cars) {
      const car = m.car;
      const v = Math.abs(car.speed);
      if (v < 4.5) continue;
      const rel = p.clone().sub(car.position);
      if (Math.abs(rel.y) > 2.2) continue;
      const fz = rel.dot(car.forward);
      const right = new THREE.Vector3(car.forward.z, 0, -car.forward.x);
      const fx = rel.dot(right);
      const s = car.spec.shape;
      if (Math.abs(fz) < s.halfLength + 0.4 && Math.abs(fx) < s.halfWidth + 0.4 && this.player.knockdown <= 0) {
        const push = car.velocity.clone().multiplyScalar(0.7).add(new THREE.Vector3(0, 4 + v * 0.15, 0));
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
        this.player.lastSafe.copy(car.position).add(new THREE.Vector3(0, 0.5, 0));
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
      if (!this.driving && this.player.position.distanceTo(new THREE.Vector3(LOCATIONS.depot.x, this.player.position.y, LOCATIONS.depot.z)) < 4 && this.wanted.stars === 0) {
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
    const r = this.jobs.update(dt, this.playerPos());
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
    return {
      state: this.state,
      fps: Math.round(this.fps),
      simMs: +this.simMs.toFixed(1),
      renderMs: +this.renderMs.toFixed(1),
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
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
      prompt: (document.querySelector('.prompt:not(.hidden)') as HTMLElement | null)?.textContent ?? null,
    };
  }

  /** Teleport the player (or their car) for automated tests. */
  debugTeleport(x: number, z: number, heading = 0) {
    const y = this.groundY(x, z);
    if (this.driving) this.driving.car.teleport(new THREE.Vector3(x, y + 1, z), heading);
    else this.player.teleport(new THREE.Vector3(x, y + 0.1, z), heading);
    this.rig.snapBehind(heading);
  }
}

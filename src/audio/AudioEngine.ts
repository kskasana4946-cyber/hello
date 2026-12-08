import * as THREE from 'three';
import { clamp } from '../core/math';

/** Sound files in public/audio (MIT, generated with remarkablegames/game-sounds). */
const SAMPLES = ['hit_heavy', 'hit_medium', 'hit_light', 'land_01', 'jump_01', 'walk_01', 'walk_02', 'walk_03', 'walk_04', 'pickup_01', 'achievement_01', 'splash_01', 'explosion_01', 'hurt_01', 'defeat_01'] as const;
type SampleName = (typeof SAMPLES)[number];

/**
 * Fully procedural WebAudio sound: engine, sirens, horn, impacts, UI blips, phone ring and an
 * ambient harbour bed (wind / surf / rain). No audio files needed. Created after a user gesture.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private engineOsc!: OscillatorNode;
  private engineOsc2!: OscillatorNode;
  private engineFilter!: BiquadFilterNode;
  private engineGain!: GainNode;
  private sirenOsc!: OscillatorNode;
  private sirenGain!: GainNode;
  private hornGain!: GainNode;
  private ambGain!: GainNode;
  private rainGain!: GainNode;
  private noiseBuf!: AudioBuffer;
  private sirenT = 0;
  muted = false;
  volume = 0.8;
  /** Spatial layer: a THREE.AudioListener on the camera and a pool of PositionalAudio voices. */
  private listener: THREE.AudioListener | null = null;
  private voices: THREE.PositionalAudio[] = [];
  private voiceIx = 0;
  private buffers = new Map<SampleName, AudioBuffer>();
  private voiceRoot = new THREE.Group();

  get ready() {
    return !!this.ctx;
  }

  /**
   * Attach the spatial listener to the camera and put the voice pool in the scene. Call once at
   * start-up; sounds start after init() (which needs a user gesture).
   */
  attach(camera: THREE.Camera, scene: THREE.Scene) {
    this.camera = camera;
    scene.add(this.voiceRoot);
  }
  private camera: THREE.Camera | null = null;

  private setupSpatial(ctx: AudioContext) {
    if (!this.camera || this.listener) return;
    THREE.AudioContext.setContext(ctx);
    this.listener = new THREE.AudioListener();
    this.listener.setMasterVolume(this.muted ? 0 : this.volume);
    this.camera.add(this.listener);
    for (let i = 0; i < 14; i++) {
      const v = new THREE.PositionalAudio(this.listener);
      v.setRefDistance(5);
      v.setRolloffFactor(1.4);
      v.setDistanceModel('inverse');
      v.panner.panningModel = 'HRTF';
      this.voiceRoot.add(v);
      this.voices.push(v);
    }
    const base = import.meta.env.BASE_URL ?? '/';
    for (const name of SAMPLES) {
      fetch(`${base}audio/${name}.ogg`)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.statusText))))
        .then((b) => ctx.decodeAudioData(b))
        .then((buf) => this.buffers.set(name, buf))
        .catch(() => { /* procedural fallback stays in use */ });
    }
  }

  /**
   * Play a sample at a world position (or at the listener when pos is omitted). Volume and pitch
   * vary a little per play so repeats do not sound mechanical. Returns false if not loaded yet.
   */
  playAt(name: SampleName, pos: THREE.Vector3 | null, volume = 1, rate = 1): boolean {
    const buf = this.buffers.get(name);
    if (!buf || !this.listener || !this.ctx || this.muted) return false;
    const v = this.voices[this.voiceIx++ % this.voices.length];
    if (v.isPlaying) v.stop();
    v.setBuffer(buf);
    v.setVolume(clamp(volume, 0, 2));
    v.setPlaybackRate(rate * (0.94 + Math.random() * 0.12));
    if (pos) v.position.copy(pos);
    else this.listener.getWorldPosition(v.position);
    v.updateMatrixWorld();
    v.play();
    return true;
  }

  init() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = (this.ctx = new Ctx());
    this.setupSpatial(ctx);
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(ctx.destination);
    this.sfx = ctx.createGain();
    this.sfx.connect(this.master);

    // White noise buffer for impacts, rain, surf.
    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    // Engine: two detuned saws through a low-pass.
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 600;
    this.engineOsc = ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc2 = ctx.createOscillator();
    this.engineOsc2.type = 'square';
    this.engineOsc.connect(this.engineFilter);
    const sub = ctx.createGain();
    sub.gain.value = 0.35;
    this.engineOsc2.connect(sub).connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain).connect(this.master);
    this.engineOsc.start();
    this.engineOsc2.start();

    // Siren.
    this.sirenOsc = ctx.createOscillator();
    this.sirenOsc.type = 'triangle';
    this.sirenGain = ctx.createGain();
    this.sirenGain.gain.value = 0;
    this.sirenOsc.connect(this.sirenGain).connect(this.master);
    this.sirenOsc.start();

    // Horn: two square tones.
    this.hornGain = ctx.createGain();
    this.hornGain.gain.value = 0;
    const hf = ctx.createBiquadFilter();
    hf.type = 'lowpass';
    hf.frequency.value = 1800;
    for (const f of [392, 494]) {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      o.connect(hf);
      o.start();
    }
    hf.connect(this.hornGain).connect(this.sfx);

    // Ambience: filtered noise loops.
    const amb = ctx.createBufferSource();
    amb.buffer = this.noiseBuf;
    amb.loop = true;
    const ambF = ctx.createBiquadFilter();
    ambF.type = 'lowpass';
    ambF.frequency.value = 380;
    this.ambGain = ctx.createGain();
    this.ambGain.gain.value = 0.05;
    amb.connect(ambF).connect(this.ambGain).connect(this.master);
    amb.start();
    const rain = ctx.createBufferSource();
    rain.buffer = this.noiseBuf;
    rain.loop = true;
    const rainF = ctx.createBiquadFilter();
    rainF.type = 'highpass';
    rainF.frequency.value = 2500;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    rain.connect(rainF).connect(this.rainGain).connect(this.master);
    rain.start(0, 0.7);
  }

  setVolume(v: number) {
    this.volume = clamp(v, 0, 1);
    if (this.ctx) this.master.gain.value = this.muted ? 0 : this.volume;
    this.listener?.setMasterVolume(this.muted ? 0 : this.volume);
  }

  toggleMute() {
    this.muted = !this.muted;
    this.setVolume(this.volume);
    return this.muted;
  }

  suspend(on: boolean) {
    if (!this.ctx) return;
    if (on) void this.ctx.suspend();
    else void this.ctx.resume();
  }

  /** Per-frame continuous sounds. */
  update(dt: number, s: { engineOn: boolean; rpm: number; throttle: number; siren: number; horn: boolean; rain: number; nearSea: number }) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const rpm01 = clamp((s.rpm - 800) / 6000, 0, 1);
    const f = 38 + rpm01 * 150;
    this.engineOsc.frequency.setTargetAtTime(f, t, 0.05);
    this.engineOsc2.frequency.setTargetAtTime(f * 0.5, t, 0.05);
    this.engineFilter.frequency.setTargetAtTime(300 + rpm01 * 1600 + s.throttle * 600, t, 0.08);
    this.engineGain.gain.setTargetAtTime(s.engineOn ? 0.07 + s.throttle * 0.05 : 0, t, 0.1);

    this.sirenT += dt;
    const wail = 650 + Math.sin(this.sirenT * 2.6) * 250;
    this.sirenOsc.frequency.setTargetAtTime(wail, t, 0.02);
    this.sirenGain.gain.setTargetAtTime(clamp(s.siren, 0, 1) * 0.06, t, 0.2);
    this.hornGain.gain.setTargetAtTime(s.horn ? 0.07 : 0, t, 0.015);
    this.rainGain.gain.setTargetAtTime(s.rain * 0.07, t, 0.5);
    this.ambGain.gain.setTargetAtTime(0.03 + s.nearSea * 0.06, t, 0.5);
  }

  private noiseBurst(duration: number, freq: number, gain: number, type: BiquadFilterType = 'lowpass') {
    const ctx = this.ctx;
    if (!ctx) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    src.connect(f).connect(g).connect(this.sfx);
    src.start(t, Math.random());
    src.stop(t + duration + 0.05);
  }

  private tone(freq: number, duration: number, gain: number, type: OscillatorType = 'sine', delay = 0, slideTo?: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const o = ctx.createOscillator();
    o.type = type;
    const g = ctx.createGain();
    const t = ctx.currentTime + delay;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + duration);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    o.connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + duration + 0.05);
  }

  /** Collision: sample chosen and scaled by impact strength (delta-v), placed at the contact. */
  crash(strength: number, pos: THREE.Vector3 | null = null) {
    const s = clamp(strength / 20, 0.1, 1);
    const name: SampleName = strength > 14 ? 'hit_heavy' : strength > 8 ? 'hit_medium' : 'hit_light';
    const played = this.playAt(name, pos, 0.5 + s * 1.3, 1.1 - s * 0.3);
    // Procedural crunch layer (quieter when the sample played).
    this.noiseBurst(0.25 + s * 0.4, 500 + s * 900, (0.25 + s * 0.4) * (played ? 0.45 : 1));
    this.tone(80, 0.3, 0.2 * s, 'sine', 0, 40);
  }
  thud(pos: THREE.Vector3 | null = null) {
    if (!this.playAt('hit_light', pos, 0.8, 0.8)) this.noiseBurst(0.18, 320, 0.35);
  }
  /** Engine-off scrape / small knocks (cones, bins). */
  knock(strength: number, pos: THREE.Vector3) {
    this.playAt('hit_light', pos, clamp(strength / 8, 0.15, 1), 1.3);
  }
  jump() {
    this.playAt('jump_01', null, 0.35);
  }
  land(strength: number) {
    this.playAt('land_01', null, clamp(strength / 8, 0.2, 1));
  }
  hurt() {
    this.playAt('hurt_01', null, 0.7);
  }
  explosion(pos: THREE.Vector3) {
    this.playAt('explosion_01', pos, 1.6, 0.9);
  }
  ui() {
    this.tone(880, 0.07, 0.06, 'triangle');
  }
  confirm() {
    this.tone(660, 0.08, 0.07, 'triangle');
    this.tone(990, 0.12, 0.07, 'triangle', 0.07);
  }
  cash() {
    if (this.playAt('pickup_01', null, 0.6)) return;
    this.tone(1318, 0.09, 0.08, 'square');
    this.tone(1760, 0.18, 0.06, 'square', 0.08);
  }
  objective() {
    if (this.playAt('achievement_01', null, 0.55)) return;
    this.tone(523, 0.12, 0.08, 'triangle');
    this.tone(659, 0.12, 0.08, 'triangle', 0.1);
    this.tone(784, 0.25, 0.08, 'triangle', 0.2);
  }
  fail() {
    if (this.playAt('defeat_01', null, 0.6)) return;
    this.tone(330, 0.3, 0.09, 'sawtooth', 0, 220);
    this.tone(220, 0.5, 0.08, 'sawtooth', 0.25, 110);
  }
  wantedUp() {
    this.tone(740, 0.1, 0.07, 'square');
    this.tone(740, 0.1, 0.07, 'square', 0.15);
  }
  phoneRing() {
    for (let i = 0; i < 3; i++) {
      this.tone(1046, 0.08, 0.06, 'sine', i * 0.5);
      this.tone(1318, 0.08, 0.06, 'sine', i * 0.5 + 0.1);
      this.tone(1046, 0.08, 0.06, 'sine', i * 0.5 + 0.2);
    }
  }
  door() {
    this.noiseBurst(0.08, 900, 0.18, 'bandpass');
    this.tone(120, 0.1, 0.12, 'sine');
  }
  splash() {
    if (this.playAt('splash_01', null, 1)) return;
    this.noiseBurst(0.8, 1200, 0.3, 'lowpass');
  }
  private stepIx = 0;
  footstep(pos: THREE.Vector3 | null = null, loud = 0.3) {
    const names: SampleName[] = ['walk_01', 'walk_02', 'walk_03', 'walk_04'];
    if (!this.playAt(names[this.stepIx++ % 4], pos, loud)) this.noiseBurst(0.05, 700, 0.04, 'bandpass');
  }
}

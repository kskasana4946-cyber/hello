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
  private brownBuf!: AudioBuffer;
  private sirenT = 0;
  // Soundscape: outdoor layers go through a bus that walls muffle; interiors have their own bed.
  private outBus!: GainNode;
  private outFilter!: BiquadFilterNode;
  private inBus!: GainNode;
  private trafficGain!: GainNode;
  private crowdGain!: GainNode;
  private engineHumGain!: GainNode;
  /** 0..1 how busy the street around the listener is (people, shops) and how much traffic is near. */
  street = { crowd: 0, traffic: 0 };
  private cricketGain!: GainNode;
  private patterGain!: GainNode;
  private patterFilter!: BiquadFilterNode;
  private bed: { gain: GainNode; stop: () => void } | null = null;
  private indoor: 'home' | 'dhaba' | 'office' | 'shed' | 'shop' | null = null;
  private timers = { horn: 3, dog: 8, thunder: 20, clink: 2, tick: 1 };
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

    // White noise buffer for impacts, rain, surf; brown noise for rumbles (traffic, roof rain).
    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.brownBuf = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const bd = this.brownBuf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < bd.length; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      bd[i] = last * 3.5;
    }

    this.outFilter = ctx.createBiquadFilter();
    this.outFilter.type = 'lowpass';
    this.outFilter.frequency.value = 18000;
    this.outBus = ctx.createGain();
    this.outBus.connect(this.outFilter).connect(this.master);
    this.inBus = ctx.createGain();
    this.inBus.connect(this.master);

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
    amb.connect(ambF).connect(this.ambGain).connect(this.outBus);
    amb.start();
    // Distant traffic: brown noise low in the mids, the city's constant hum.
    this.trafficGain = ctx.createGain();
    this.trafficGain.gain.value = 0;
    const tr = this.loop(this.brownBuf);
    const trF = ctx.createBiquadFilter();
    trF.type = 'bandpass';
    trF.frequency.value = 220;
    trF.Q.value = 0.6;
    tr.connect(trF).connect(this.trafficGain).connect(this.outBus);
    // Market crowd: many voices blur into a speech-band murmur that swells and falls.
    this.crowdGain = ctx.createGain();
    this.crowdGain.gain.value = 0;
    for (const [fq, rate, pan] of [[520, 0.31, -0.5], [900, 0.47, 0.45], [1350, 0.23, 0]] as const) {
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = fq;
      f.Q.value = 1.4;
      const g = ctx.createGain();
      g.gain.value = 0.6;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = rate;
      const lg = ctx.createGain();
      lg.gain.value = 0.35;
      lfo.connect(lg).connect(g.gain);
      lfo.start();
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      this.loop(this.noiseBuf, 0.9 + Math.random() * 0.2).connect(f).connect(g).connect(p).connect(this.crowdGain);
    }
    this.crowdGain.connect(this.outBus);
    // Two-stroke and CNG engines puttering past close by: a buzzy low band that follows traffic.
    this.engineHumGain = ctx.createGain();
    this.engineHumGain.gain.value = 0;
    const eh = ctx.createOscillator();
    eh.type = 'sawtooth';
    eh.frequency.value = 58;
    const ehLfo = ctx.createOscillator();
    ehLfo.frequency.value = 0.37;
    const ehLfoG = ctx.createGain();
    ehLfoG.gain.value = 9;
    ehLfo.connect(ehLfoG).connect(eh.frequency);
    const ehF = ctx.createBiquadFilter();
    ehF.type = 'lowpass';
    ehF.frequency.value = 420;
    eh.connect(ehF).connect(this.engineHumGain).connect(this.outBus);
    eh.start(); ehLfo.start();
    // Crickets: a 4.6 kHz tone gated in chirps by a fast square LFO, slowly swelling.
    this.cricketGain = ctx.createGain();
    this.cricketGain.gain.value = 0;
    for (const [f, rate, pan] of [[4600, 28, -0.6], [4950, 31, 0.5], [4300, 24, 0.1]] as const) {
      const o = ctx.createOscillator();
      o.frequency.value = f;
      const gate = ctx.createGain();
      gate.gain.value = 0;
      const lfo = ctx.createOscillator();
      lfo.type = 'square';
      lfo.frequency.value = rate;
      const lfoG = ctx.createGain();
      lfoG.gain.value = 0.5;
      lfo.connect(lfoG).connect(gate.gain);
      const swell = ctx.createOscillator();
      swell.frequency.value = 0.6 + Math.random() * 0.5;
      const swellG = ctx.createGain();
      swellG.gain.value = 0.5;
      const chirp = ctx.createGain();
      chirp.gain.value = 0.5;
      swell.connect(swellG).connect(chirp.gain);
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      o.connect(gate).connect(chirp).connect(p).connect(this.cricketGain);
      o.start(); lfo.start(); swell.start();
    }
    this.cricketGain.connect(this.outBus);
    const rain = ctx.createBufferSource();
    rain.buffer = this.noiseBuf;
    rain.loop = true;
    const rainF = ctx.createBiquadFilter();
    rainF.type = 'highpass';
    rainF.frequency.value = 2500;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    rain.connect(rainF).connect(this.rainGain).connect(this.outBus);
    rain.start(0, 0.7);
    // Rain patter: denser, lower layer; indoors it becomes the drumming on the roof.
    this.patterGain = ctx.createGain();
    this.patterGain.gain.value = 0;
    this.patterFilter = ctx.createBiquadFilter();
    this.patterFilter.type = 'bandpass';
    this.patterFilter.frequency.value = 1100;
    this.patterFilter.Q.value = 0.5;
    this.loop(this.noiseBuf, 1.3).connect(this.patterFilter).connect(this.patterGain).connect(this.master);
    // Audio unlocks on the first click: if Mara is already indoors, start that room's bed now.
    const k = this.indoor;
    this.indoor = null;
    if (k) this.setIndoor(k);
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
  update(dt: number, s: { engineOn: boolean; rpm: number; throttle: number; siren: number; horn: boolean; rain: number; nearSea: number; night?: number; inCar?: boolean }) {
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
    this.soundscape(dt, s.night ?? 0, s.rain, !!s.inCar);
  }

  private loop(buf: AudioBuffer, rate = 1) {
    const src = this.ctx!.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = rate;
    src.start(0, Math.random() * buf.duration);
    return src;
  }

  /**
   * Bhiwadi by ear: the traffic hum and far-off horns by day, crickets and street dogs at night,
   * rain hiss and patter (on the roof when indoors) with thunder in a downpour. Walls and the car
   * body muffle the outdoor bus.
   */
  private soundscape(dt: number, night: number, rain: number, inCar: boolean) {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const inside = !!this.indoor;
    const day = 1 - night;
    this.outFilter.frequency.setTargetAtTime(inside ? 520 : inCar ? 2400 : 18000, t, 0.15);
    this.outBus.gain.setTargetAtTime(inside ? 0.45 : inCar ? 0.6 : 1, t, 0.15);
    this.trafficGain.gain.setTargetAtTime((0.05 + day * 0.07 + this.street.traffic * 0.05) * (1 - rain * 0.3), t, 1);
    this.crowdGain.gain.setTargetAtTime(this.street.crowd * 0.022 * (1 - rain * 0.6) * (inside ? 0.4 : 1), t, 1.2);
    this.engineHumGain.gain.setTargetAtTime(this.street.traffic * 0.012, t, 0.8);
    this.cricketGain.gain.setTargetAtTime(night > 0.5 ? 0.006 * (night - 0.5) * 2 * (1 - rain) : 0, t, 1.5);
    this.patterGain.gain.setTargetAtTime(rain * (inside ? 0.05 : 0.035), t, 0.6);
    this.patterFilter.frequency.setTargetAtTime(inside ? 380 : 1100, t, 0.3);

    const T = this.timers;
    // Distant horns: often by day, now and then at night.
    if ((T.horn -= dt) < 0) {
      T.horn = (day > 0.5 ? 2.5 : 9) + Math.random() * (day > 0.5 ? 6 : 18);
      this.distantHorn();
    }
    // Street dogs bark at night.
    if ((T.dog -= dt) < 0) {
      T.dog = 10 + Math.random() * 25;
      if (night > 0.5 && rain < 0.5) this.bark();
    }
    // Thunder in heavy rain.
    if ((T.thunder -= dt) < 0) {
      T.thunder = 18 + Math.random() * 40;
      if (rain > 0.75) this.thunder();
    }
    // Interior one-shots: clinking steel at the dhaba, keyboard ticks in offices, clanks in the shed.
    if (this.indoor && (T.clink -= dt) < 0) {
      if (this.indoor === 'dhaba') { T.clink = 0.8 + Math.random() * 2.5; this.clink(); }
      else if (this.indoor === 'office') { T.clink = 2 + Math.random() * 4; for (let i = 0; i < 4 + Math.floor(Math.random() * 6); i++) this.tick(i * 0.11 + Math.random() * 0.05); }
      else if (this.indoor === 'shed') { T.clink = 4 + Math.random() * 8; this.clank(); }
      else T.clink = 5;
    }
  }

  private toBus(node: AudioNode, outdoor: boolean, pan = 0) {
    const p = this.ctx!.createStereoPanner();
    p.pan.value = pan;
    node.connect(p).connect(outdoor ? this.outBus : this.inBus);
  }

  /** Horns from street traffic around the listener (world positions). */
  hornsAt(points: THREE.Vector3[]) {
    if (!this.ctx || !this.camera || !points.length) return;
    const cam = this.camera.getWorldPosition(new THREE.Vector3());
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.getWorldQuaternion(new THREE.Quaternion()));
    for (const p of points.slice(0, 2)) {
      const d = p.distanceTo(cam);
      if (d > 90) continue;
      const rel = p.clone().sub(cam).normalize();
      this.distantHorn(clamp(0.05 * 12 / Math.max(12, d), 0.004, 0.05), clamp(rel.dot(right), -0.9, 0.9), d < 30 ? 2600 : 1400);
    }
  }

  private distantHorn(level = 0.006 + Math.random() * 0.006, pan = Math.random() * 2 - 1, cutoff = 900) {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    const base = 330 + Math.random() * 160;
    const len = 0.18 + Math.random() * 0.5;
    const beeps = Math.random() < 0.4 ? 2 : 1;
    for (const m of [1, 1.26]) {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = base * m;
      o.connect(f);
      o.start(t);
      o.stop(t + beeps * (len + 0.12) + 0.1);
    }
    g.gain.setValueAtTime(0, t);
    for (let i = 0; i < beeps; i++) {
      const s = t + i * (len + 0.12);
      g.gain.linearRampToValueAtTime(level, s + 0.02);
      g.gain.setValueAtTime(level, s + len);
      g.gain.linearRampToValueAtTime(0, s + len + 0.04);
    }
    f.connect(g);
    this.toBus(g, true, pan);
  }

  private bark() {
    const ctx = this.ctx!;
    const n = 2 + Math.floor(Math.random() * 3);
    const pan = Math.random() * 2 - 1;
    const pitch = 0.8 + Math.random() * 0.5;
    for (let i = 0; i < n; i++) {
      const t = ctx.currentTime + i * (0.28 + Math.random() * 0.12);
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 6;
      bp.frequency.setValueAtTime(700 * pitch, t);
      bp.frequency.exponentialRampToValueAtTime(380 * pitch, t + 0.16);
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(420 * pitch, t);
      o.frequency.exponentialRampToValueAtTime(230 * pitch, t + 0.16);
      const og = ctx.createGain();
      og.gain.value = 0.25;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.05, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      src.connect(bp).connect(g);
      o.connect(og).connect(bp);
      this.toBus(g, true, pan);
      src.start(t, Math.random());
      src.stop(t + 0.25);
      o.start(t);
      o.stop(t + 0.25);
    }
  }

  private thunder() {
    const ctx = this.ctx!;
    const t = ctx.currentTime + Math.random() * 0.5;
    const src = ctx.createBufferSource();
    src.buffer = this.brownBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(900, t);
    f.frequency.exponentialRampToValueAtTime(90, t + 4);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.18, t + 0.8);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 5);
    src.connect(f).connect(g);
    // Thunder comes through walls almost unmuffled: send it straight to the master.
    g.connect(this.master);
    src.start(t, Math.random() * 2);
    src.stop(t + 5.2);
  }

  private clink() {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const f = 2200 + Math.random() * 1800;
    for (const m of [1, 2.76]) {
      const o = ctx.createOscillator();
      o.frequency.value = f * m;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.012 / m, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.connect(g);
      this.toBus(g, false, Math.random() * 1.4 - 0.7);
      o.start(t);
      o.stop(t + 0.4);
    }
  }

  private tick(delay: number) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 3000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.012, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
    src.connect(f).connect(g);
    this.toBus(g, false, 0.3);
    src.start(t, Math.random());
    src.stop(t + 0.05);
  }

  private clank() {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    for (const [fr, gg] of [[180, 0.05], [497, 0.025], [1130, 0.012]] as const) {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = fr * (0.9 + Math.random() * 0.2);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gg, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
      o.connect(g);
      this.toBus(g, false, Math.random() * 2 - 1);
      o.start(t);
      o.stop(t + 1.5);
    }
  }

  /** Switch the interior sound bed (null = outdoors). */
  setIndoor(kind: AudioEngine['indoor']) {
    if (kind === this.indoor) return;
    this.indoor = kind;
    this.timers.clink = 1;
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.bed) {
      const old = this.bed;
      old.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.2);
      setTimeout(() => old.stop(), 1200);
      this.bed = null;
    }
    if (!kind) return;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(this.inBus);
    const nodes: AudioScheduledSourceNode[] = [];
    const add = (src: AudioScheduledSourceNode, chain: AudioNode[], level: number) => {
      const g = ctx.createGain();
      g.gain.value = level;
      let n: AudioNode = src;
      for (const c of chain) n = n.connect(c);
      n.connect(g).connect(gain);
      nodes.push(src);
    };
    const filt = (type: BiquadFilterType, f: number, q = 0.7) => {
      const b = ctx.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      return b;
    };
    // Ceiling fan: soft air rushing, pulsing with the blades.
    const fan = () => {
      const src = this.loop(this.noiseBuf, 0.6);
      const am = ctx.createGain();
      am.gain.value = 0.7;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 3.2;
      const lg = ctx.createGain();
      lg.gain.value = 0.3;
      lfo.connect(lg).connect(am.gain);
      lfo.start();
      nodes.push(lfo);
      add(src, [filt('lowpass', 420), am], 0.05);
    };
    const hum = (f: number, level: number) => {
      const o = ctx.createOscillator();
      o.frequency.value = f;
      o.start();
      add(o, [], level);
    };
    const murmur = (level: number) => {
      // Voices: band-limited noise with slow, uneven swells.
      const src = this.loop(this.brownBuf, 2.2);
      const am = ctx.createGain();
      am.gain.value = 0.6;
      for (const fr of [0.31, 0.53, 1.7]) {
        const lfo = ctx.createOscillator();
        lfo.frequency.value = fr;
        const lg = ctx.createGain();
        lg.gain.value = 0.15;
        lfo.connect(lg).connect(am.gain);
        lfo.start();
        nodes.push(lfo);
      }
      add(src, [filt('bandpass', 520, 1.2), am], level);
    };
    if (kind === 'home') { fan(); hum(50, 0.006); }
    if (kind === 'dhaba') { fan(); murmur(0.07); add(this.loop(this.noiseBuf, 1), [filt('bandpass', 3800, 1.5)], 0.012); /* sizzle */ }
    if (kind === 'office') { fan(); hum(100, 0.004); hum(200, 0.002); murmur(0.02); }
    if (kind === 'shed') { add(this.loop(this.brownBuf, 0.7), [filt('lowpass', 160)], 0.12); }
    if (kind === 'shop') { fan(); murmur(0.025); }
    gain.gain.setTargetAtTime(1, ctx.currentTime, 0.4);
    this.bed = { gain, stop: () => { for (const n of nodes) { try { n.stop(); } catch { /* already stopped */ } } gain.disconnect(); } };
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

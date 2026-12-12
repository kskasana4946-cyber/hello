import type { Input } from '../input/Input';
import { MAP_ATTRIBUTION } from '../world/CityLayout';
import { presetSettings, type GraphicsPreset, type GraphicsSettings } from '../render/Graphics';

export interface Settings {
  volume: number;
  invertY: boolean;
  sensitivity: number;
  graphics: GraphicsSettings;
  /** Legacy (pre-graphics-menu) field, migrated on load. */
  quality?: 'high' | 'low';
  /** Which revision of the game last settled the graphics (by the player or by auto-tuning). */
  tuneRev?: number;
  /** The player picked these graphics themselves (never overridden by an update). */
  graphicsByPlayer?: boolean;
}

const CONTROLS_HTML = `
<table class="controls">
<tr><th></th><th>Keyboard / mouse</th><th>Gamepad</th><th>Touch</th></tr>
<tr><td>Move / steer</td><td>W A S D</td><td>Left stick</td><td>Left joystick</td></tr>
<tr><td>Camera</td><td>Mouse (click to capture)</td><td>Right stick</td><td>Drag right side</td></tr>
<tr><td>Accelerate / brake</td><td>W / S</td><td>RT / LT</td><td>GAS / BRAKE</td></tr>
<tr><td>Sprint</td><td>Shift</td><td>B or L3</td><td>RUN</td></tr>
<tr><td>Jump / handbrake</td><td>Space</td><td>A</td><td>JUMP / DRIFT</td></tr>
<tr><td>Jetpack (on foot)</td><td>Space again in mid-air, hold</td><td>A again, hold</td><td>JUMP twice, hold</td></tr>
<tr><td>Enter / exit, interact</td><td>E or F</td><td>Y</td><td>ACT / EXIT</td></tr>
<tr><td>Horn</td><td>H</td><td>LB</td><td></td></tr>
<tr><td>Look behind</td><td>Q</td><td>RB</td><td></td></tr>
<tr><td>First-person view (look with the mouse)</td><td>V</td><td>R3</td><td></td></tr>
<tr><td>Flip car</td><td>R</td><td>X</td><td></td></tr>
<tr><td>Aircraft: throttle</td><td>W / S (hold S at idle on the ground to brake)</td><td>RT / LT</td><td>GAS / BRAKE</td></tr>
<tr><td>Aircraft: bank, pitch, rudder</td><td>A D roll, Arrows pitch (↓ nose up), ← → rudder</td><td>Left stick (rudder: none yet)</td><td>Joystick</td></tr>
<tr><td>Phone</td><td>Tab or P</td><td>Back / View</td><td>📱</td></tr>
<tr><td>Pause</td><td>Esc</td><td>Start</td><td>❚❚</td></tr>
<tr><td>Dialogue choice</td><td>1 2 3 or arrows + Enter</td><td>D-pad + A</td><td>Tap</td></tr>
<tr><td>Map (tap a place to set a waypoint)</td><td>M</td><td></td><td>Tap the minimap</td></tr>
<tr><td>Mute</td><td>K</td><td></td><td></td></tr>
<tr><td>Cheat codes</td><td>&#96; (key left of 1)</td><td></td><td>📱 → Codes</td></tr>
</table>`;

type MenuItem = { label: string; action: () => void; disabled?: boolean };

/** Title screen, pause menu, settings, controls and chapter-complete screens. */
export class Menus {
  readonly root: HTMLDivElement;
  private panel: HTMLDivElement;
  private focus = 0;
  current: 'title' | 'pause' | 'settings' | 'controls' | 'complete' | 'cheats' | null = null;
  private backTo: (() => void) | null = null;
  onSound: (() => void) | null = null;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'menus hidden';
    this.panel = document.createElement('div');
    this.panel.className = 'menu-panel';
    this.root.appendChild(this.panel);
    parent.appendChild(this.root);
  }

  get open() {
    return this.current !== null;
  }

  hide() {
    // Drop focus so a later Enter/Space keypress cannot re-activate a hidden button.
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.current = null;
    this.root.classList.add('hidden');
  }

  private show(kind: NonNullable<Menus['current']>, html: string, items: MenuItem[], cls = '') {
    this.current = kind;
    this.root.className = `menus menu-${kind} ${cls}`;
    this.panel.innerHTML = html;
    const list = document.createElement('div');
    list.className = 'menu-list';
    for (const it of items) {
      const b = document.createElement('button');
      b.className = 'menu-item';
      b.textContent = it.label;
      b.disabled = !!it.disabled;
      b.addEventListener('click', () => {
        this.onSound?.();
        it.action();
      });
      list.appendChild(b);
    }
    this.panel.appendChild(list);
    this.focus = items.findIndex((i) => !i.disabled);
    this.highlight();
  }

  private buttons() {
    return [...this.panel.querySelectorAll<HTMLButtonElement>('.menu-item')].filter((b) => !b.disabled);
  }

  private highlight() {
    const items = this.buttons();
    items.forEach((b, i) => b.classList.toggle('focused', i === this.focus));
  }

  showTitle(opts: { canContinue: boolean; onNew: () => void; onContinue: () => void; settings: Settings; onSettings: (s: Settings) => void }) {
    const html = `<h1 class="logo big">HARBOR <span>VALE</span></h1>
      <p class="tagline">A courier. A sealed case. Bhiwadi wants it back.</p>`;
    const items: MenuItem[] = [];
    if (opts.canContinue) items.push({ label: 'Continue', action: opts.onContinue });
    items.push({ label: 'New game', action: opts.onNew });
    items.push({ label: 'Controls', action: () => this.showControls(() => this.showTitle(opts)) });
    items.push({ label: 'Settings', action: () => this.showSettings(opts.settings, opts.onSettings, () => this.showTitle(opts)) });
    this.show('title', html, items);
    this.backTo = null;
    const credit = document.createElement('p');
    credit.className = 'map-credit';
    credit.textContent = `${MAP_ATTRIBUTION} Characters: Mixamo / Ready Player Me sample models (three.js examples). Coupe: "Car Concept" © 2024 Darmstadt Graphics Group, CC BY 4.0. Cones: "Traffic Cone" © 2024 hinndia, CC BY 4.0 (Khronos glTF Sample Assets). Sounds: remarkablegames/game-sounds (MIT).`;
    this.panel.appendChild(credit);
  }

  showPause(opts: { onResume: () => void; onSave: () => void; onQuit: () => void; settings: Settings; onSettings: (s: Settings) => void; cheats?: { list: { code: string; effect: string }[]; run: (code: string) => string } }) {
    const items: MenuItem[] = [
      { label: 'Resume', action: opts.onResume },
      { label: 'Save game', action: opts.onSave },
      ...(opts.cheats ? [{ label: 'Cheats', action: () => this.showCheats(opts.cheats!, () => this.showPause(opts)) }] : []),
      { label: 'Controls', action: () => this.showControls(() => this.showPause(opts)) },
      { label: 'Settings', action: () => this.showSettings(opts.settings, opts.onSettings, () => this.showPause(opts)) },
      { label: 'Quit to title', action: opts.onQuit },
    ];
    this.show('pause', '<h2>Paused</h2>', items);
    this.backTo = opts.onResume;
  }

  /** Every cheat as a button: pick one to switch it on (no typing needed). */
  showCheats(cheats: { list: { code: string; effect: string }[]; run: (code: string) => string }, back: () => void) {
    const items: MenuItem[] = cheats.list.map((c) => ({
      label: `${c.effect}  ·  ${c.code}`,
      action: () => {
        const msg = cheats.run(c.code);
        const st = this.panel.querySelector('.cheat-status');
        if (st) st.textContent = `✔ ${msg}`;
      },
    }));
    items.push({ label: 'Back', action: back });
    this.show('cheats', '<h2>Cheats</h2><p class="cheat-status">Pick a cheat to use it. (Or press ` in play and type the code.)</p>', items);
    this.backTo = back;
  }

  showControls(back: () => void) {
    this.show('controls', `<h2>Controls</h2>${CONTROLS_HTML}`, [{ label: 'Back', action: back }]);
    this.backTo = back;
  }

  showSettings(s: Settings, onChange: (s: Settings) => void, back: () => void) {
    const html = `<h2>Settings</h2>
      <div class="settings-tabs"><button class="tab" data-tab="general">General</button><button class="tab" data-tab="graphics">Graphics</button></div>
      <div class="settings-body"></div>`;
    this.show('settings', html, [{ label: 'Back', action: back }]);
    this.backTo = back;
    const body = this.panel.querySelector<HTMLElement>('.settings-body')!;
    const tabs = this.panel.querySelectorAll<HTMLButtonElement>('.tab');
    const commit = (next: Settings) => {
      Object.assign(s, next);
      onChange({ ...s, graphics: { ...s.graphics } });
    };
    const sel = (k: string, value: string | number, opts: [string | number, string][]) =>
      `<select data-g="${k}">${opts.map(([v, l]) => `<option value="${v}"${String(v) === String(value) ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
    const chk = (k: string, on: boolean) => `<input type="checkbox" data-g="${k}"${on ? ' checked' : ''}>`;
    const range = (k: string, v: number, min: number, max: number, step: number) => `<input type="range" data-g="${k}" min="${min}" max="${max}" step="${step}" value="${v}"><output>${k === 'drawDistance' ? Math.round(v) + ' m' : Math.round(v * 100) + '%'}</output>`;

    const renderGeneral = () => {
      body.innerHTML = `
        <label class="setting">Volume <input type="range" min="0" max="1" step="0.05" value="${s.volume}" data-k="volume"></label>
        <label class="setting">Camera sensitivity <input type="range" min="0.4" max="2.5" step="0.1" value="${s.sensitivity}" data-k="sensitivity"></label>
        <label class="setting">Invert camera Y <input type="checkbox" data-k="invertY"${s.invertY ? ' checked' : ''}></label>`;
      body.querySelectorAll<HTMLInputElement>('[data-k]').forEach((inp) =>
        inp.addEventListener('input', () => {
          const k = inp.dataset.k!;
          const next = { ...s };
          if (k === 'invertY') next.invertY = inp.checked;
          else if (k === 'volume') next.volume = parseFloat(inp.value);
          else if (k === 'sensitivity') next.sensitivity = parseFloat(inp.value);
          commit(next);
        }),
      );
    };
    const renderGraphics = () => {
      const g = s.graphics;
      body.innerHTML = `
        <label class="setting">Preset ${sel('preset', g.preset, [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra'], ['custom', 'Custom']])}</label>
        <label class="setting">Resolution ${range('resolution', g.resolution, 0.5, 1, 0.05)}</label>
        <label class="setting">Shadows ${sel('shadows', g.shadows, [[0, 'Off'], [1, 'Low'], [2, 'Medium'], [3, 'High']])}</label>
        <label class="setting">Draw distance ${range('drawDistance', g.drawDistance, 300, 2000, 50)}</label>
        <label class="setting">Anti-aliasing ${sel('antialias', g.antialias, [['off', 'Off'], ['fxaa', 'FXAA (fast)'], ['smaa', 'SMAA (sharper)'], ['msaa', 'MSAA 4x']])}</label>
        <label class="setting">Bloom (glow) ${chk('bloom', g.bloom)}</label>
        <label class="setting">Reflections ${sel('reflections', g.reflections ?? 2, [[0, 'Sky only'], [1, 'Low'], [2, 'High']])}</label>
        <label class="setting">Ambient occlusion ${chk('ambientOcclusion', g.ambientOcclusion)}</label>
        <label class="setting">Colour grading ${chk('colorGrade', g.colorGrade)}</label>
        <label class="setting">Traffic density ${range('traffic', g.traffic, 0.25, 1.5, 0.05)}</label>
        <label class="setting">Crowd density ${range('crowd', g.crowd, 0.25, 1.5, 0.05)}</label>
        <label class="setting">Keep 30+ fps (lower detail when needed) ${chk('adaptive', g.adaptive !== false)}</label>
        <label class="setting">FPS limit ${sel('fpsCap', g.fpsCap, [[0, 'Unlimited'], [60, '60'], [30, '30']])}</label>
        <label class="setting">Show FPS ${chk('showFps', g.showFps)}</label>`;
      body.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-g]').forEach((inp) =>
        inp.addEventListener('input', () => {
          const k = inp.dataset.g as keyof GraphicsSettings;
          const before = s.graphics.preset;
          let g2: GraphicsSettings = { ...s.graphics };
          if (k === 'preset') {
            const p = inp.value as GraphicsPreset;
            g2 = p === 'custom' ? { ...g2, preset: 'custom' } : presetSettings(p, g2);
          } else {
            const raw = inp instanceof HTMLInputElement && inp.type === 'checkbox' ? inp.checked : inp.value;
            const num = ['resolution', 'drawDistance', 'traffic', 'crowd', 'shadows', 'fpsCap', 'reflections'];
            (g2 as unknown as Record<string, unknown>)[k] = num.includes(k) ? parseFloat(raw as string) : raw;
            if (k !== 'showFps' && k !== 'fpsCap' && k !== 'adaptive') g2.preset = 'custom';
          }
          commit({ ...s, graphics: g2 });
          if (k === 'preset' || g2.preset !== before) renderGraphics();
          else {
            const out = inp.parentElement?.querySelector('output');
            if (out) out.textContent = k === 'drawDistance' ? `${Math.round(g2.drawDistance)} m` : `${Math.round((g2[k] as number) * 100)}%`;
          }
        }),
      );
    };
    const select = (t: string) => {
      tabs.forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
      if (t === 'graphics') renderGraphics();
      else renderGeneral();
    };
    tabs.forEach((b) => b.addEventListener('click', () => select(b.dataset.tab!)));
    select('general');
  }

  showComplete(opts: { chapter: number; title: string; summary: string; next: string; onContinue: () => void; onNext?: () => void }) {
    const html = `<div class="complete-kicker">Chapter ${opts.chapter} complete</div><h2>${opts.title}</h2><p class="complete-summary">${opts.summary}</p><p class="complete-next">${opts.next}</p>`;
    const buttons = [{ label: 'Continue in free roam', action: opts.onContinue }];
    if (opts.onNext) buttons.unshift({ label: `Play Chapter ${opts.chapter + 1}`, action: opts.onNext });
    this.show('complete', html, buttons);
    this.backTo = null;
  }

  update(input: Input) {
    if (!this.current) return;
    const items = this.buttons();
    if (!items.length) return;
    if (input.pressed('up')) { this.focus = (this.focus - 1 + items.length) % items.length; this.highlight(); }
    if (input.pressed('down')) { this.focus = (this.focus + 1) % items.length; this.highlight(); }
    if (input.pressed('confirm') || (input.lastDevice === 'gamepad' && input.pressed('jump'))) items[this.focus]?.click();
    if (this.backTo && input.pressed('back')) this.backTo();
  }
}

import type { Input } from '../input/Input';

export interface Settings {
  volume: number;
  quality: 'high' | 'low';
  invertY: boolean;
  sensitivity: number;
}

const CONTROLS_HTML = `
<table class="controls">
<tr><th></th><th>Keyboard / mouse</th><th>Gamepad</th><th>Touch</th></tr>
<tr><td>Move / steer</td><td>W A S D</td><td>Left stick</td><td>Left joystick</td></tr>
<tr><td>Camera</td><td>Mouse (click to capture)</td><td>Right stick</td><td>Drag right side</td></tr>
<tr><td>Accelerate / brake</td><td>W / S</td><td>RT / LT</td><td>GAS / BRAKE</td></tr>
<tr><td>Sprint</td><td>Shift</td><td>B or L3</td><td>RUN</td></tr>
<tr><td>Jump / handbrake</td><td>Space</td><td>A</td><td>JUMP / DRIFT</td></tr>
<tr><td>Enter / exit, interact</td><td>E or F</td><td>Y</td><td>ACT / EXIT</td></tr>
<tr><td>Horn</td><td>H</td><td>LB</td><td></td></tr>
<tr><td>Look behind</td><td>Q</td><td>RB</td><td></td></tr>
<tr><td>Flip car</td><td>R</td><td>X</td><td></td></tr>
<tr><td>Phone</td><td>Tab or P</td><td>Back / View</td><td>📱</td></tr>
<tr><td>Pause</td><td>Esc</td><td>Start</td><td>❚❚</td></tr>
<tr><td>Dialogue choice</td><td>1 2 3 or arrows + Enter</td><td>D-pad + A</td><td>Tap</td></tr>
<tr><td>Mute</td><td>M</td><td></td><td></td></tr>
</table>`;

type MenuItem = { label: string; action: () => void; disabled?: boolean };

/** Title screen, pause menu, settings, controls and chapter-complete screens. */
export class Menus {
  readonly root: HTMLDivElement;
  private panel: HTMLDivElement;
  private focus = 0;
  current: 'title' | 'pause' | 'settings' | 'controls' | 'complete' | null = null;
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
      <p class="tagline">A courier. A sealed case. A city that wants it back.</p>`;
    const items: MenuItem[] = [];
    if (opts.canContinue) items.push({ label: 'Continue', action: opts.onContinue });
    items.push({ label: 'New game', action: opts.onNew });
    items.push({ label: 'Controls', action: () => this.showControls(() => this.showTitle(opts)) });
    items.push({ label: 'Settings', action: () => this.showSettings(opts.settings, opts.onSettings, () => this.showTitle(opts)) });
    this.show('title', html, items);
    this.backTo = null;
  }

  showPause(opts: { onResume: () => void; onSave: () => void; onQuit: () => void; settings: Settings; onSettings: (s: Settings) => void }) {
    const items: MenuItem[] = [
      { label: 'Resume', action: opts.onResume },
      { label: 'Save game', action: opts.onSave },
      { label: 'Controls', action: () => this.showControls(() => this.showPause(opts)) },
      { label: 'Settings', action: () => this.showSettings(opts.settings, opts.onSettings, () => this.showPause(opts)) },
      { label: 'Quit to title', action: opts.onQuit },
    ];
    this.show('pause', '<h2>Paused</h2>', items);
    this.backTo = opts.onResume;
  }

  showControls(back: () => void) {
    this.show('controls', `<h2>Controls</h2>${CONTROLS_HTML}`, [{ label: 'Back', action: back }]);
    this.backTo = back;
  }

  showSettings(s: Settings, onChange: (s: Settings) => void, back: () => void) {
    const html = `<h2>Settings</h2>
      <label class="setting">Volume <input type="range" min="0" max="1" step="0.05" value="${s.volume}" data-k="volume"></label>
      <label class="setting">Mouse sensitivity <input type="range" min="0.4" max="2.5" step="0.1" value="${s.sensitivity}" data-k="sensitivity"></label>
      <label class="setting">Graphics <select data-k="quality"><option value="high"${s.quality === 'high' ? ' selected' : ''}>High (shadows)</option><option value="low"${s.quality === 'low' ? ' selected' : ''}>Low (faster)</option></select></label>
      <label class="setting">Invert camera Y <input type="checkbox" data-k="invertY"${s.invertY ? ' checked' : ''}></label>`;
    this.show('settings', html, [{ label: 'Back', action: back }]);
    this.backTo = back;
    this.panel.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-k]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const k = inp.dataset.k as keyof Settings;
        const next = { ...s };
        if (k === 'invertY') next.invertY = (inp as HTMLInputElement).checked;
        else if (k === 'quality') next.quality = inp.value as Settings['quality'];
        else next[k] = parseFloat(inp.value);
        Object.assign(s, next);
        onChange(next);
      });
    });
  }

  showComplete(opts: { chapter: number; title: string; summary: string; next: string; onContinue: () => void }) {
    const html = `<div class="complete-kicker">Chapter ${opts.chapter} complete</div><h2>${opts.title}</h2><p class="complete-summary">${opts.summary}</p><p class="complete-next">${opts.next}</p>`;
    this.show('complete', html, [{ label: 'Continue in free roam', action: opts.onContinue }]);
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

import type { Input } from '../input/Input';
import type { Line, StoryHost } from '../story/types';

const SPEAKER_COLOR: Record<string, string> = {
  Mara: '#67d1c9', Juno: '#f2b544', Teo: '#b9c3c9', Ines: '#f28ba8', Unknown: '#c39bff', Silas: '#c39bff', Dispatch: '#f2b544', Narrator: '#ffffff',
};

/**
 * Conversation box with typewriter text, branching choices (keys 1-3, D-pad, click / tap) and a
 * non-blocking "radio" mode for calls made while driving.
 */
export class Dialogue {
  readonly root: HTMLDivElement;
  private nameEl: HTMLDivElement;
  private textEl: HTMLDivElement;
  private choicesEl: HTMLDivElement;
  private hintEl: HTMLDivElement;
  private queue: Line[] = [];
  private line: Line | null = null;
  private shown = 0;
  private onDone: (() => void) | null = null;
  private mode: 'talk' | 'radio' = 'talk';
  private autoTimer = 0;
  private selected = 0;
  private host: StoryHost | null = null;
  onSound: ((kind: 'blip' | 'choose') => void) | null = null;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'dialogue hidden';
    this.root.innerHTML = '<div class="dlg-name"></div><div class="dlg-text"></div><div class="dlg-choices"></div><div class="dlg-hint"></div>';
    parent.appendChild(this.root);
    this.nameEl = this.root.querySelector('.dlg-name')!;
    this.textEl = this.root.querySelector('.dlg-text')!;
    this.choicesEl = this.root.querySelector('.dlg-choices')!;
    this.hintEl = this.root.querySelector('.dlg-hint')!;
    this.root.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.dlg-choice')) return;
      this.advance();
    });
  }

  get active() {
    return !!this.line;
  }
  get blocking() {
    return this.active && this.mode === 'talk';
  }

  start(lines: Line[], mode: 'talk' | 'radio', host: StoryHost, onDone: () => void) {
    this.queue = [...lines];
    this.mode = mode;
    this.onDone = onDone;
    this.host = host;
    this.root.classList.remove('hidden');
    this.root.classList.toggle('radio', mode === 'radio');
    this.next();
  }

  private next() {
    const line = this.queue.shift() ?? null;
    this.line = line;
    if (!line) {
      this.root.classList.add('hidden');
      const cb = this.onDone;
      this.onDone = null;
      cb?.();
      return;
    }
    this.shown = 0;
    this.selected = 0;
    this.nameEl.textContent = line.who === 'Unknown' ? 'Unknown caller' : line.who;
    this.nameEl.style.color = SPEAKER_COLOR[line.who] ?? '#fff';
    this.textEl.textContent = '';
    this.choicesEl.innerHTML = '';
    this.autoTimer = 1.6 + line.text.length * 0.045;
    this.hintEl.textContent = this.mode === 'radio' ? '' : 'E / Enter / tap to continue';
  }

  private renderChoices() {
    const line = this.line!;
    if (!line.choices || this.choicesEl.childElementCount) return;
    this.hintEl.textContent = '1-3, arrows + Enter, or tap to choose';
    line.choices.forEach((c, i) => {
      const b = document.createElement('button');
      b.className = 'dlg-choice';
      b.innerHTML = `<span class="dlg-key">${i + 1}</span><span>${c.text}</span>${c.hint ? `<small>${c.hint}</small>` : ''}`;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.choose(i);
      });
      this.choicesEl.appendChild(b);
    });
    this.highlight();
  }

  private highlight() {
    [...this.choicesEl.children].forEach((c, i) => c.classList.toggle('selected', i === this.selected));
  }

  private choose(i: number) {
    const c = this.line?.choices?.[i];
    if (!c || !this.host) return;
    this.onSound?.('choose');
    c.effect(this.host);
    if (c.then) this.queue.unshift(...c.then);
    this.next();
  }

  /** QA: drop whatever is being said, with no callback (the caller has stopped the story). */
  cancel() {
    this.queue = [];
    this.line = null;
    this.onDone = null;
    this.root.classList.add('hidden');
  }

  advance() {
    if (!this.line) return;
    if (this.shown < this.line.text.length) {
      this.shown = this.line.text.length;
      this.textEl.textContent = this.line.text;
      return;
    }
    if (this.line.choices) return;
    this.onSound?.('blip');
    this.next();
  }

  update(dt: number, input: Input) {
    if (!this.line) return;
    if (this.shown < this.line.text.length) {
      this.shown = Math.min(this.line.text.length, this.shown + dt * 60);
      this.textEl.textContent = this.line.text.slice(0, Math.floor(this.shown));
    } else if (this.line.choices) this.renderChoices();

    if (this.line.choices && this.shown >= this.line.text.length) {
      const n = this.line.choices.length;
      if (input.pressed('choice1')) return this.choose(0);
      if (input.pressed('choice2') && n > 1) return this.choose(1);
      if (input.pressed('choice3') && n > 2) return this.choose(2);
      if (input.pressed('up') || input.pressed('left')) { this.selected = (this.selected + n - 1) % n; this.highlight(); }
      if (input.pressed('down') || input.pressed('right')) { this.selected = (this.selected + 1) % n; this.highlight(); }
      if (input.pressed('confirm') || (input.pressed('jump') && input.lastDevice === 'gamepad')) this.choose(this.selected);
      return;
    }
    if (this.mode === 'radio') {
      this.autoTimer -= dt;
      if (this.autoTimer <= 0) this.next();
      if (input.pressed('confirm')) this.advance();
      return;
    }
    if (input.pressed('interact') || input.pressed('confirm') || input.pressed('jump')) this.advance();
  }
}

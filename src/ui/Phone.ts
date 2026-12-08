import type { Input } from '../input/Input';
import { WORLD_SIZE } from '../world/CityLayout';

export interface PhoneHost {
  chapters(): { n: number; title: string; act: number; status: 'done' | 'current' | 'locked' | 'coming' }[];
  storyStatus(): string;
  /** Start the next playable chapter from free roam; returns a reason if it cannot start now. */
  playChapter(n: number): string | null;
  alignment(): { protect: number; cashout: number; expose: number };
  jobStatus(): string | null;
  canStartJob(): string | null;
  startJob(): void;
  cancelJob(): void;
  taxiDestinations(): { id: string; name: string }[];
  taxi(id: string): string | null;
  messages(): { from: string; text: string }[];
  save(): void;
  mapInfo(): { x: number; z: number; heading: number; objective: { x: number; z: number } | null };
  mapImage(): HTMLCanvasElement;
  codes(): { code: string; effect: string }[];
  runCode(code: string): string;
}

type Screen = 'home' | 'missions' | 'jobs' | 'taxi' | 'map' | 'messages' | 'codes';

/**
 * Mara's phone: missions, courier jobs, taxi fast-travel, a city map, messages and saving.
 * Works with mouse/touch (tap), keyboard (arrows, Enter, Esc) and gamepad (D-pad, A, B).
 */
export class Phone {
  readonly root: HTMLDivElement;
  private body: HTMLDivElement;
  private titleEl: HTMLDivElement;
  open = false;
  private screen: Screen = 'home';
  private focus = 0;
  onClose: (() => void) | null = null;
  onSound: (() => void) | null = null;

  constructor(parent: HTMLElement, private host: PhoneHost) {
    this.root = document.createElement('div');
    this.root.className = 'phone hidden';
    this.root.innerHTML = `<div class="phone-frame"><div class="phone-top"><span class="phone-title"></span><button class="phone-close" aria-label="Close phone">✕</button></div><div class="phone-body"></div><div class="phone-foot">↑↓ select · Enter open · Esc back</div></div>`;
    parent.appendChild(this.root);
    this.body = this.root.querySelector('.phone-body')!;
    this.titleEl = this.root.querySelector('.phone-title')!;
    this.root.querySelector('.phone-close')!.addEventListener('click', () => this.close());
  }

  toggle() {
    if (this.open) this.close();
    else this.show();
  }

  show() {
    this.open = true;
    this.root.classList.remove('hidden');
    this.go('home');
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.root.classList.add('hidden');
    this.onClose?.();
  }

  private go(s: Screen) {
    this.screen = s;
    this.focus = 0;
    this.render();
  }

  private button(label: string, sub: string, onClick: () => void, disabled = false) {
    const b = document.createElement('button');
    b.className = 'phone-item';
    b.disabled = disabled;
    b.innerHTML = `<span>${label}</span>${sub ? `<small>${sub}</small>` : ''}`;
    b.addEventListener('click', () => {
      this.onSound?.();
      onClick();
    });
    this.body.appendChild(b);
    return b;
  }

  private note(html: string) {
    const d = document.createElement('div');
    d.className = 'phone-note';
    d.innerHTML = html;
    this.body.appendChild(d);
  }

  private render() {
    this.body.innerHTML = '';
    const h = this.host;
    const titles: Record<Screen, string> = { home: 'Harbor Vale', missions: 'Story', jobs: 'Courier Jobs', taxi: 'Bhiwadi Cabs', map: 'Map', messages: 'Messages', codes: 'Codes' };
    this.titleEl.textContent = titles[this.screen];
    switch (this.screen) {
      case 'home':
        this.button('📋 Story', h.storyStatus(), () => this.go('missions'));
        this.button('📦 Courier jobs', h.jobStatus() ?? 'Deliveries for cash', () => this.go('jobs'));
        this.button('🚕 Call a taxi', '$25 to anywhere in the city', () => this.go('taxi'));
        this.button('🗺 Map', 'Full city map', () => this.go('map'));
        this.button('✉ Messages', `${h.messages().length} message${h.messages().length === 1 ? '' : 's'}`, () => this.go('messages'));
        this.button('💾 Save game', 'Saves to this browser', () => { h.save(); this.close(); });
        this.button('🔑 Codes', 'Cheat codes', () => this.go('codes'));
        break;
      case 'codes': {
        const wrap = document.createElement('div');
        wrap.className = 'phone-note';
        wrap.innerHTML = '<input class="phone-code" type="text" placeholder="Type a code" autocomplete="off" spellcheck="false" maxlength="20">';
        this.body.appendChild(wrap);
        const inp = wrap.querySelector('input')!;
        this.button('Apply code', '', () => {
          this.note(h.runCode(inp.value));
          inp.value = '';
        });
        const table = document.createElement('table');
        table.className = 'codes-list';
        table.innerHTML = h.codes().map((c) => `<tr><td>${c.code}</td><td>${c.effect}</td></tr>`).join('');
        this.body.appendChild(table);
        this.button('← Back', '', () => this.go('home'));
        break;
      }
      case 'missions': {
        const a = h.alignment();
        this.note(`<b>Now:</b> ${h.storyStatus()}<br><span class="align">Protect ${a.protect} · Cash out ${a.cashout} · Expose ${a.expose}</span>`);
        for (const c of h.chapters()) {
          const icon = c.status === 'done' ? '✔' : c.status === 'current' ? '▶' : c.status === 'coming' ? '…' : '🔒';
          const label = c.status === 'coming' ? 'Coming in a later build' : c.status === 'locked' ? 'Locked' : c.status === 'done' ? 'Complete' : 'In progress';
          this.button(`${icon} ${c.n}. ${c.title}`, `Act ${c.act} · ${label}`, () => {
            if (c.status !== 'current') return;
            const err = h.playChapter(c.n);
            if (err) this.note(`<span class="warn">${err}</span>`);
            else this.close();
          }, c.status !== 'current' && c.status !== 'done');
        }
        this.button('← Back', '', () => this.go('home'));
        break;
      }
      case 'jobs': {
        const status = h.jobStatus();
        if (status) {
          this.note(status);
          this.button('Cancel current job', 'No pay', () => { h.cancelJob(); this.close(); });
        } else {
          const blocked = h.canStartJob();
          this.note('Pick up a parcel and deliver it across town. Faster and gentler pays better.');
          this.button('Accept next job', blocked ?? 'Go!', () => { h.startJob(); this.close(); }, !!blocked);
        }
        this.button('← Back', '', () => this.go('home'));
        break;
      }
      case 'taxi':
        for (const d of h.taxiDestinations()) {
          this.button(d.name, '$25', () => {
            const err = h.taxi(d.id);
            if (err) this.note(`<span class="warn">${err}</span>`);
            else this.close();
          });
        }
        this.button('← Back', '', () => this.go('home'));
        break;
      case 'map': {
        const c = document.createElement('canvas');
        c.className = 'phone-map';
        c.width = c.height = 512;
        const g = c.getContext('2d')!;
        g.drawImage(h.mapImage(), 0, 0, 512, 512);
        const info = h.mapInfo();
        const tx = (v: number) => ((v + WORLD_SIZE / 2) / WORLD_SIZE) * 512;
        if (info.objective) {
          g.fillStyle = '#ffd23f';
          g.beginPath();
          g.arc(tx(info.objective.x), tx(info.objective.z), 8, 0, Math.PI * 2);
          g.fill();
        }
        g.fillStyle = '#ffffff';
        g.strokeStyle = '#0b1a24';
        g.lineWidth = 3;
        g.beginPath();
        g.arc(tx(info.x), tx(info.z), 7, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        this.body.appendChild(c);
        this.button('← Back', '', () => this.go('home'));
        break;
      }
      case 'messages':
        for (const m of [...h.messages()].reverse()) this.note(`<b>${m.from}</b><br>${m.text}`);
        if (!h.messages().length) this.note('No messages yet.');
        this.button('← Back', '', () => this.go('home'));
        break;
    }
    this.highlight();
  }

  private items() {
    return [...this.body.querySelectorAll<HTMLButtonElement>('.phone-item')];
  }

  private highlight() {
    const items = this.items();
    if (!items.length) return;
    this.focus = Math.max(0, Math.min(this.focus, items.length - 1));
    items.forEach((b, i) => b.classList.toggle('focused', i === this.focus));
    items[this.focus].scrollIntoView({ block: 'nearest' });
  }

  update(input: Input) {
    if (!this.open) return;
    const items = this.items();
    if (input.pressed('up')) { this.focus = (this.focus - 1 + items.length) % items.length; this.highlight(); }
    if (input.pressed('down')) { this.focus = (this.focus + 1) % items.length; this.highlight(); }
    if (input.pressed('confirm') || (input.lastDevice === 'gamepad' && input.pressed('jump'))) items[this.focus]?.click();
    if (input.pressed('back') || input.pressed('phone')) {
      if (this.screen === 'home' || input.pressed('phone')) this.close();
      else this.go('home');
    }
  }
}

import { formatMoney } from '../core/math';
import { Minimap } from './Minimap';
import { formatDistance, type NavStep } from '../ai/Navigator';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement, html?: string) {
  const e = document.createElement(tag);
  e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  parent?.appendChild(e);
  return e;
}

export interface HudState {
  cash: number;
  stars: number;
  searching: boolean;
  health: number;
  stamina: number;
  /** Jetpack fuel 0..100, or null when Mara has no jetpack on foot. */
  jet: number | null;
  vehicle: { speedKmh: number; gear: number; health: number; name: string } | null;
  clock: string;
  weather: string;
  bust: number;
}

const WEATHER_ICON: Record<string, string> = { clear: '☀', cloudy: '☁', rain: '🌧', fog: '🌫' };

/**
 * In-game heads-up display (DOM). Layout: mission tracker top-left, money / wanted / clock top-right,
 * minimap with health and stamina bottom-left, speedometer bottom-right, prompts bottom-centre.
 */
export class HUD {
  readonly root: HTMLDivElement;
  readonly minimap: Minimap;
  private tracker: HTMLDivElement;
  private chapterEl: HTMLDivElement;
  private objectiveEl: HTMLDivElement;
  private distEl: HTMLSpanElement;
  private timerEl: HTMLDivElement;
  private hintEl: HTMLDivElement;
  private cashEl: HTMLDivElement;
  private starsEl: HTMLDivElement;
  private clockEl: HTMLDivElement;
  private healthFill: HTMLDivElement;
  private staminaFill: HTMLDivElement;
  private jetWrap: HTMLDivElement;
  private jetFill: HTMLDivElement;
  private vehHealthWrap: HTMLDivElement;
  private vehHealthFill: HTMLDivElement;
  private speedo: HTMLDivElement;
  private promptEl: HTMLDivElement;
  private toastWrap: HTMLDivElement;
  private titleEl: HTMLDivElement;
  private bigEl: HTMLDivElement;
  private bustEl: HTMLDivElement;
  private fadeEl: HTMLDivElement;
  private lastCash = -1;
  private lastStars = -1;
  private hintTimer = 0;
  private fpsEl: HTMLDivElement;
  private navEl: HTMLDivElement;
  private navArrow: HTMLDivElement;
  private navDist: HTMLDivElement;
  private navText: HTMLDivElement;
  private navTotal: HTMLDivElement;
  private navKey = '';
  /** Tapping or clicking the minimap (opens the big map). */
  onMapTap: (() => void) | null = null;

  setFpsVisible(on: boolean) {
    this.fpsEl.classList.toggle('hidden', !on);
  }

  setFps(fps: number) {
    this.fpsEl.textContent = `${Math.round(fps)} FPS`;
  }

  constructor(parent: HTMLElement) {
    this.root = el('div', 'hud hidden', parent);
    this.tracker = el('div', 'tracker hidden', this.root);
    this.fpsEl = el('div', 'fps-counter hidden', parent);
    this.chapterEl = el('div', 'tracker-chapter', this.tracker);
    const obj = el('div', 'tracker-objective', this.tracker);
    this.objectiveEl = el('div', 'tracker-text', obj);
    this.distEl = el('span', 'tracker-dist', obj);
    this.timerEl = el('div', 'tracker-timer hidden', this.tracker);
    this.hintEl = el('div', 'tracker-hint hidden', this.tracker);

    const status = el('div', 'status', this.root);
    this.clockEl = el('div', 'status-clock', status);
    this.cashEl = el('div', 'status-cash', status);
    this.starsEl = el('div', 'status-stars', status);
    this.starsEl.setAttribute('aria-label', 'Wanted level');
    for (let i = 0; i < 5; i++) el('span', 'star', this.starsEl, '★');

    const bl = el('div', 'bottom-left', this.root);
    const mapWrap = el('div', 'minimap', bl);
    this.minimap = new Minimap(200);
    mapWrap.appendChild(this.minimap.canvas);
    mapWrap.title = 'Open the map (M)';
    mapWrap.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
    mapWrap.addEventListener('click', (e) => { e.stopPropagation(); this.onMapTap?.(); });

    // Turn-by-turn directions (a waypoint, or the current objective).
    this.navEl = el('div', 'nav hidden', this.root);
    this.navArrow = el('div', 'nav-arrow', this.navEl);
    const navBody = el('div', 'nav-body', this.navEl);
    this.navDist = el('div', 'nav-dist', navBody);
    this.navText = el('div', 'nav-text', navBody);
    this.navTotal = el('div', 'nav-total', navBody);
    const bars = el('div', 'bars', bl);
    const hb = el('div', 'bar bar-health', bars, '<span class="bar-label">HP</span>');
    this.healthFill = el('div', 'bar-fill', hb);
    const sb = el('div', 'bar bar-stamina', bars, '<span class="bar-label">ST</span>');
    this.staminaFill = el('div', 'bar-fill', sb);
    this.jetWrap = el('div', 'bar bar-jet hidden', bars, '<span class="bar-label">JET</span>');
    this.jetFill = el('div', 'bar-fill', this.jetWrap);
    this.jetFill.style.background = 'linear-gradient(90deg,#ff9a3c,#ffd27a)';
    this.vehHealthWrap = el('div', 'bar bar-vehicle hidden', bars, '<span class="bar-label">CAR</span>');
    this.vehHealthFill = el('div', 'bar-fill', this.vehHealthWrap);

    this.speedo = el('div', 'speedo hidden', this.root);
    this.promptEl = el('div', 'prompt hidden', this.root);
    this.toastWrap = el('div', 'toasts', this.root);
    this.titleEl = el('div', 'title-card hidden', parent);
    this.bigEl = el('div', 'big-message hidden', parent);
    this.bustEl = el('div', 'bust-meter hidden', this.root, '<div class="bust-label">STOP RESISTING</div><div class="bust-track"><div class="bust-fill"></div></div>');
    this.fadeEl = el('div', 'fade', parent);
  }

  setVisible(v: boolean) {
    this.root.classList.toggle('hidden', !v);
  }

  setChapter(label: string | null) {
    this.chapterEl.textContent = label ?? '';
  }

  setObjective(text: string | null, timer?: number | null) {
    this.tracker.classList.toggle('hidden', !text);
    if (text && this.objectiveEl.textContent !== text) {
      this.objectiveEl.textContent = text;
      this.tracker.classList.remove('pulse');
      void this.tracker.offsetWidth;
      this.tracker.classList.add('pulse');
    }
    if (timer === undefined || timer === null) this.timerEl.classList.add('hidden');
    else {
      this.timerEl.classList.remove('hidden');
      const t = Math.ceil(timer);
      this.timerEl.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
      this.timerEl.classList.toggle('urgent', timer < 20);
    }
  }

  setHint(text: string | null, seconds = 9) {
    this.hintEl.classList.toggle('hidden', !text);
    if (text) this.hintEl.textContent = text;
    this.hintTimer = seconds;
  }

  /** Directions card: the next manoeuvre, or hidden with null. `label` names the destination. */
  setNav(step: NavStep | null, label = '') {
    this.navEl.classList.toggle('hidden', !step);
    if (!step) { this.navKey = ''; return; }
    const key = step.arrow + step.text;
    if (key !== this.navKey) {
      this.navKey = key;
      this.navArrow.innerHTML = NAV_ICON[step.arrow];
      this.navText.textContent = step.text;
      this.navEl.classList.remove('flash');
      void this.navEl.offsetWidth;
      this.navEl.classList.add('flash');
    }
    this.navDist.textContent = step.arrow === 'arrive' && step.dist < 30 ? 'Arriving' : formatDistance(step.dist);
    this.navTotal.textContent = `${label ? label + ' · ' : ''}${formatDistance(step.remaining)}`;
  }

  setDistance(m: number | null) {
    this.distEl.textContent = m === null ? '' : m > 1000 ? ` · ${(m / 1000).toFixed(1)} km` : ` · ${Math.round(m)} m`;
  }

  prompt(text: string | null, key = 'E') {
    this.promptEl.classList.toggle('hidden', !text);
    if (text) this.promptEl.innerHTML = `<kbd>${key}</kbd> ${text}`;
  }

  toast(text: string, kind: 'info' | 'cash' | 'warn' | 'good' = 'info') {
    const t = el('div', `toast toast-${kind}`, this.toastWrap, '');
    t.textContent = text;
    setTimeout(() => t.classList.add('out'), 3200);
    setTimeout(() => t.remove(), 3800);
    while (this.toastWrap.children.length > 4) this.toastWrap.firstChild?.remove();
  }

  title(title: string, sub: string | undefined, seconds: number) {
    this.titleEl.innerHTML = `<div class="title-main">${title}</div>${sub ? `<div class="title-sub">${sub}</div>` : ''}`;
    this.titleEl.classList.remove('hidden', 'out');
    setTimeout(() => this.titleEl.classList.add('out'), seconds * 1000 - 500);
    setTimeout(() => this.titleEl.classList.add('hidden'), seconds * 1000);
  }

  big(text: string, sub: string, kind: 'fail' | 'busted' | 'down' | 'good', seconds = 3) {
    this.bigEl.className = `big-message big-${kind}`;
    this.bigEl.innerHTML = `<div class="big-main">${text}</div><div class="big-sub">${sub}</div>`;
    setTimeout(() => this.bigEl.classList.add('hidden'), seconds * 1000);
  }

  fade(on: boolean) {
    this.fadeEl.classList.toggle('on', on);
  }

  update(dt: number, s: HudState) {
    if (s.cash !== this.lastCash) {
      this.cashEl.textContent = formatMoney(s.cash);
      if (this.lastCash >= 0) {
        this.cashEl.classList.remove('bump');
        void this.cashEl.offsetWidth;
        this.cashEl.classList.add('bump');
      }
      this.lastCash = s.cash;
    }
    if (s.stars !== this.lastStars) {
      const stars = this.starsEl.children;
      for (let i = 0; i < 5; i++) stars[i].classList.toggle('on', i < s.stars);
      this.starsEl.classList.toggle('active', s.stars > 0);
      this.lastStars = s.stars;
    }
    this.starsEl.classList.toggle('searching', s.searching);
    this.clockEl.textContent = `${WEATHER_ICON[s.weather] ?? ''} ${s.clock}`;
    this.healthFill.style.width = `${s.health}%`;
    this.healthFill.classList.toggle('low', s.health < 30);
    this.staminaFill.style.width = `${s.stamina}%`;
    this.jetWrap.classList.toggle('hidden', s.jet === null);
    if (s.jet !== null) this.jetFill.style.width = `${s.jet}%`;
    this.vehHealthWrap.classList.toggle('hidden', !s.vehicle);
    this.speedo.classList.toggle('hidden', !s.vehicle);
    if (s.vehicle) {
      this.vehHealthFill.style.width = `${s.vehicle.health}%`;
      this.speedo.innerHTML = `<div class="speed">${Math.round(s.vehicle.speedKmh)}</div><div class="speed-unit">km/h · ${s.vehicle.gear < 0 ? 'R' : s.vehicle.gear === 0 ? 'N' : s.vehicle.gear}</div><div class="speed-name">${s.vehicle.name}</div>`;
    }
    this.bustEl.classList.toggle('hidden', s.bust <= 0.02);
    (this.bustEl.querySelector('.bust-fill') as HTMLDivElement).style.width = `${s.bust * 100}%`;
    if (this.hintTimer > 0) {
      this.hintTimer -= dt;
      if (this.hintTimer <= 0) this.hintEl.classList.add('hidden');
    }
  }
}

/** Direction arrows (white, 40x40): straight, bears, turns, sharp turns, U-turn and the finish. */
const turnPath = (deg: number) =>
  `<svg viewBox="-20 -20 40 40" width="40" height="40"><path d="M0 17 V2 ${deg === 0 ? 'V-14' : `Q0 -6 ${(Math.sin((deg * Math.PI) / 180) * 13).toFixed(1)} ${(-Math.cos((deg * Math.PI) / 180) * 13 - 2).toFixed(1)}`}" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/><path d="M0 -9 L-7 -2 M0 -9 L7 -2" transform="${deg === 0 ? 'translate(0,-6)' : `translate(${(Math.sin((deg * Math.PI) / 180) * 13).toFixed(1)},${(-Math.cos((deg * Math.PI) / 180) * 13 - 2).toFixed(1)}) rotate(${deg}) translate(0,9)`}" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const NAV_ICON: Record<NavStep['arrow'], string> = {
  straight: turnPath(0),
  'slight-left': turnPath(-45),
  left: turnPath(-90),
  'sharp-left': turnPath(-135),
  'slight-right': turnPath(45),
  right: turnPath(90),
  'sharp-right': turnPath(135),
  uturn: '<svg viewBox="-20 -20 40 40" width="40" height="40"><path d="M6 17 V-4 A7 7 0 0 0 -8 -4 V8" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/><path d="M-15 1 L-8 8 L-1 1" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  arrive: '<svg viewBox="-20 -20 40 40" width="40" height="40"><path d="M0 18 C-3 8 -12 2 -12 -6 A12 12 0 0 1 12 -6 C12 2 3 8 0 18 Z" fill="#e0408a" stroke="#fff" stroke-width="3"/><circle cx="0" cy="-6" r="4.5" fill="#fff"/></svg>',
};

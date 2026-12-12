/**
 * Original cheat codes. Press ` (the key left of 1) during play and type one, or use the phone's
 * Codes app on touch devices.
 */
export interface CheatHost {
  addCash(amount: number, reason: string): void;
  heal(): void;
  clearWanted(): void;
  repairCar(): boolean;
  /** 'random' spawns a different vehicle every time. Returns the vehicle's name. */
  spawnCar(kind: 'coupe' | 'police' | 'van' | 'sedan' | 'auto' | 'bike' | 'scooter' | 'random'): string;
  setWeather(w: 'clear' | 'rain' | 'fog'): void;
  setHour(h: number): void;
  toggle(flag: CheatFlag): boolean;
  toast(text: string): void;
}

export type CheatFlag = 'moonJump' | 'emptyStreets' | 'rushHour' | 'turbo';

export interface CheatDef {
  code: string;
  effect: string;
  run: (h: CheatHost) => string;
}

export const CHEATS: CheatDef[] = [
  { code: 'PAISAVASOOL', effect: '+$5,000 cash', run: (h) => (h.addCash(5000, 'Paisa vasool'), 'Cash +$5,000') },
  { code: 'CHAIBREAK', effect: 'Full health and stamina', run: (h) => (h.heal(), 'Health and stamina restored') },
  { code: 'THANDARAHO', effect: 'Clear wanted level', run: (h) => (h.clearWanted(), 'Wanted level cleared') },
  { code: 'JUGAAD', effect: 'Repair and right your car', run: (h) => (h.repairCar() ? 'Car fixed, jugaad style' : 'Get in a car first') },
  { code: 'SAWAARI', effect: 'Spawn a sports coupe', run: (h) => (h.spawnCar('coupe'), 'Your ride is here') },
  { code: 'GAADIBULAO', effect: 'Spawn a vehicle (different every time)', run: (h) => `${h.spawnCar('random')} delivered` },
  { code: 'AUTOWALA', effect: 'Spawn an auto-rickshaw', run: (h) => (h.spawnCar('auto'), 'Auto-rickshaw, ready to go') },
  { code: 'SIRENWALI', effect: 'Spawn a patrol car', run: (h) => (h.spawnCar('police'), 'Patrol car spawned') },
  { code: 'DOPAHIYA', effect: 'Spawn a motorcycle', run: (h) => (h.spawnCar('bike'), 'Motorcycle, ready to ride') },
  { code: 'SCOOTERLAO', effect: 'Spawn a scooter', run: (h) => (h.spawnCar('scooter'), 'Scooter, ready to ride') },
  { code: 'BAARISH', effect: 'Rain', run: (h) => (h.setWeather('rain'), 'Monsoon rain') },
  { code: 'AANDHI', effect: 'Dust storm / haze', run: (h) => (h.setWeather('fog'), 'Dust storm rolling in') },
  { code: 'SAAFMAUSAM', effect: 'Clear skies', run: (h) => (h.setWeather('clear'), 'Clear skies') },
  { code: 'RAATKO', effect: 'Jump to 22:00', run: (h) => (h.setHour(22), 'Night falls') },
  { code: 'SUBAHHO', effect: 'Jump to 07:00', run: (h) => (h.setHour(7), 'Good morning, Bhiwadi') },
  { code: 'UDAAN', effect: 'Moon jump (toggle)', run: (h) => (h.toggle('moonJump') ? 'Moon jump ON' : 'Moon jump OFF') },
  { code: 'KHALISADAK', effect: 'Empty streets (toggle)', run: (h) => (h.toggle('emptyStreets') ? 'Streets cleared' : 'Traffic is back') },
  { code: 'BHEEDBHAAD', effect: 'Rush hour crowds (toggle)', run: (h) => (h.toggle('rushHour') ? 'Rush hour!' : 'Rush hour over') },
  { code: 'TOOFAN', effect: 'Turbo engine (toggle)', run: (h) => (h.toggle('turbo') ? 'Turbo ON' : 'Turbo OFF') },
];

/** A small code box: press ` (backquote / tilde key) during play, type a code, press Enter. */
export class CheatListener {
  private box: HTMLDivElement;
  private input: HTMLInputElement;
  enabled = () => true;

  constructor(private host: CheatHost, parent: HTMLElement) {
    this.box = document.createElement('div');
    this.box.className = 'cheat-box hidden';
    this.box.innerHTML = '<label>Enter code <input type="text" autocomplete="off" spellcheck="false" maxlength="20"></label><div class="cheat-pick"></div><span class="cheat-hint">Type a code, or pick one (↑↓ + Enter, or click) · Esc to close</span>';
    parent.appendChild(this.box);
    this.input = this.box.querySelector('input')!;
    this.pick = this.box.querySelector('.cheat-pick')!;
    this.input.addEventListener('input', () => { this.sel = 0; this.renderPick(); });
    // Keep focus in the box while a list entry is clicked.
    this.pick.addEventListener('mousedown', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Backquote' && this.enabled() && document.activeElement !== this.input) {
        e.preventDefault();
        this.show();
      }
    });
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = this.matches().length;
        if (n) this.sel = (this.sel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
        this.renderPick();
      } else if (e.key === 'Enter') {
        // An exact code wins; otherwise the highlighted entry of the list.
        const typed = this.input.value.trim();
        const exact = CHEATS.some((c) => c.code === typed.toUpperCase().replace(/[^A-Z]/g, ''));
        const pickd = this.matches()[this.sel];
        this.apply(exact || !pickd ? typed : pickd.code);
      } else if (e.key === 'Escape' || e.code === 'Backquote') {
        e.preventDefault();
        this.hide();
      }
    });
    this.input.addEventListener('blur', () => this.hide());
  }

  get open() {
    return !this.box.classList.contains('hidden');
  }

  private pick: HTMLDivElement;
  private sel = 0;

  /** Cheats whose code or effect matches what has been typed so far. */
  private matches() {
    const q = this.input.value.trim().toUpperCase();
    if (!q) return CHEATS;
    return CHEATS.filter((c) => c.code.includes(q.replace(/[^A-Z]/g, '')) || c.effect.toUpperCase().includes(q));
  }

  private renderPick() {
    const list = this.matches();
    this.pick.innerHTML = '';
    list.forEach((c, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = i === this.sel ? 'sel' : '';
      b.innerHTML = `<b>${c.code}</b>${c.effect}`;
      b.addEventListener('click', () => this.apply(c.code));
      this.pick.appendChild(b);
    });
    (this.pick.children[this.sel] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' });
  }

  private apply(code: string) {
    this.host.toast(`Code: ${this.run(code)}`);
    this.hide();
  }

  show() {
    if (document.pointerLockElement) document.exitPointerLock();
    this.box.classList.remove('hidden');
    this.input.value = '';
    this.sel = 0;
    this.renderPick();
    setTimeout(() => this.input.focus(), 0);
  }

  hide() {
    this.box.classList.add('hidden');
    this.input.blur();
  }

  /** Runs a code by name; returns the result text (or an error). */
  run(code: string): string {
    const c = CHEATS.find((x) => x.code === code.trim().toUpperCase().replace(/[^A-Z]/g, ''));
    if (!c) return 'Unknown code';
    return c.run(this.host);
  }
}

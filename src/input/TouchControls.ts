import type { Action, Input } from './Input';

/**
 * On-screen controls for phones and tablets: a floating joystick on the left half, camera drag
 * on the right half, and context buttons. Only shown once a touch is detected.
 */
export class TouchControls {
  readonly root: HTMLDivElement;
  private stick: HTMLDivElement;
  private knob: HTMLDivElement;
  private stickId: number | null = null;
  private lookId: number | null = null;
  private stickOrigin = { x: 0, y: 0 };
  private lookLast = { x: 0, y: 0 };
  private buttons = new Map<string, HTMLButtonElement>();
  enabled = false;

  constructor(private input: Input, parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'touch-layer hidden';
    this.root.innerHTML = `
      <div class="touch-zone touch-left"></div>
      <div class="touch-zone touch-right"></div>
      <div class="touch-stick"><div class="touch-knob"></div></div>
      <div class="touch-buttons"></div>`;
    parent.appendChild(this.root);
    this.stick = this.root.querySelector('.touch-stick')!;
    this.knob = this.root.querySelector('.touch-knob')!;
    const left = this.root.querySelector<HTMLDivElement>('.touch-left')!;
    const right = this.root.querySelector<HTMLDivElement>('.touch-right')!;
    const btnWrap = this.root.querySelector<HTMLDivElement>('.touch-buttons')!;

    const defs: [string, string, Action | 'gas' | 'brake'][] = [
      ['jump', 'JUMP', 'jump'],
      ['sprint', 'RUN', 'sprint'],
      ['interact', 'ENTER', 'interact'],
      ['gas', 'GAS', 'gas'],
      ['brake', 'BRAKE', 'brake'],
      ['handbrake', 'DRIFT', 'handbrake'],
      ['phone', '📱', 'phone'],
      ['pause', '❚❚', 'pause'],
    ];
    for (const [id, label, action] of defs) {
      const b = document.createElement('button');
      b.className = `touch-btn tb-${id}`;
      b.textContent = label;
      b.setAttribute('aria-label', id);
      const on = (e: Event) => {
        e.preventDefault();
        b.classList.add('down');
        if (action === 'gas') this.pedals.throttle = 1;
        else if (action === 'brake') this.pedals.brake = 1;
        else this.input.setTouchAction(action, true);
        this.input.setTouchPedals(this.pedals.throttle, this.pedals.brake);
      };
      const off = (e: Event) => {
        e.preventDefault();
        b.classList.remove('down');
        if (action === 'gas') this.pedals.throttle = 0;
        else if (action === 'brake') this.pedals.brake = 0;
        else this.input.setTouchAction(action, false);
        this.input.setTouchPedals(this.pedals.throttle, this.pedals.brake);
      };
      b.addEventListener('pointerdown', on);
      b.addEventListener('pointerup', off);
      b.addEventListener('pointercancel', off);
      b.addEventListener('pointerleave', off);
      btnWrap.appendChild(b);
      this.buttons.set(id, b);
    }

    left.addEventListener('pointerdown', (e) => {
      if (this.stickId !== null) return;
      this.stickId = e.pointerId;
      left.setPointerCapture(e.pointerId);
      this.stickOrigin = { x: e.clientX, y: e.clientY };
      this.stick.style.left = `${e.clientX}px`;
      this.stick.style.top = `${e.clientY}px`;
      this.stick.classList.add('active');
    });
    left.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickId) return;
      const r = 56;
      let dx = e.clientX - this.stickOrigin.x, dy = e.clientY - this.stickOrigin.y;
      const len = Math.hypot(dx, dy);
      if (len > r) { dx *= r / len; dy *= r / len; }
      this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.input.setTouchMove(dx / r, -dy / r);
    });
    const endStick = (e: PointerEvent) => {
      if (e.pointerId !== this.stickId) return;
      this.stickId = null;
      this.knob.style.transform = '';
      this.stick.classList.remove('active');
      this.input.setTouchMove(0, 0);
    };
    left.addEventListener('pointerup', endStick);
    left.addEventListener('pointercancel', endStick);

    right.addEventListener('pointerdown', (e) => {
      if (this.lookId !== null) return;
      this.lookId = e.pointerId;
      right.setPointerCapture(e.pointerId);
      this.lookLast = { x: e.clientX, y: e.clientY };
    });
    right.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.lookId) return;
      this.input.addTouchLook(e.clientX - this.lookLast.x, e.clientY - this.lookLast.y);
      this.lookLast = { x: e.clientX, y: e.clientY };
    });
    const endLook = (e: PointerEvent) => {
      if (e.pointerId === this.lookId) this.lookId = null;
    };
    right.addEventListener('pointerup', endLook);
    right.addEventListener('pointercancel', endLook);

    window.addEventListener('touchstart', () => this.enable(), { once: true, passive: true });
    if (matchMedia('(pointer: coarse)').matches) this.enable();
  }

  private pedals = { throttle: 0, brake: 0 };

  enable() {
    this.enabled = true;
    this.input.lastDevice = 'touch';
  }

  /** Show the buttons that make sense for the current context. */
  setContext(visible: boolean, mode: 'foot' | 'vehicle') {
    this.root.classList.toggle('hidden', !(visible && this.enabled));
    const show = (id: string, on: boolean) => this.buttons.get(id)?.classList.toggle('hidden', !on);
    show('jump', mode === 'foot');
    show('sprint', mode === 'foot');
    show('gas', mode === 'vehicle');
    show('brake', mode === 'vehicle');
    show('handbrake', mode === 'vehicle');
    const interact = this.buttons.get('interact');
    if (interact) interact.textContent = mode === 'vehicle' ? 'EXIT' : 'ACT';
  }
}

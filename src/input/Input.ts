import { clamp } from '../core/math';

/**
 * Unified input. Keyboard/mouse, gamepad and touch all write into one action state, so gameplay
 * code only ever asks "how much throttle?" or "was interact pressed this frame?".
 */
export type Action =
  | 'jump' | 'sprint' | 'interact' | 'handbrake' | 'horn' | 'phone' | 'pause'
  | 'cameraReset' | 'flip' | 'confirm' | 'back' | 'up' | 'down' | 'left' | 'right'
  | 'choice1' | 'choice2' | 'choice3' | 'mute' | 'map' | 'lookBehind' | 'pov' | 'physicsDebug';

export type Device = 'keyboard' | 'gamepad' | 'touch';

const KEY_BINDINGS: Record<string, Action[]> = {
  Space: ['jump', 'handbrake'],
  ShiftLeft: ['sprint'], ShiftRight: ['sprint'],
  KeyE: ['interact'], KeyF: ['interact'],
  KeyH: ['horn'],
  Tab: ['phone'], KeyP: ['phone'],
  Escape: ['pause', 'back'],
  KeyC: ['cameraReset'],
  KeyR: ['flip'],
  Enter: ['confirm'], NumpadEnter: ['confirm'],
  Backspace: ['back'],
  ArrowUp: ['up'], ArrowDown: ['down'], ArrowLeft: ['left'], ArrowRight: ['right'],
  Digit1: ['choice1'], Digit2: ['choice2'], Digit3: ['choice3'],
  KeyM: ['map'],
  KeyK: ['mute'],
  KeyQ: ['lookBehind'],
  KeyV: ['pov'],
  F3: ['physicsDebug'],
};

// Standard gamepad mapping indices.
const PAD = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
const PAD_BINDINGS: [number, Action[]][] = [
  [PAD.A, ['jump', 'handbrake', 'confirm']],
  [PAD.B, ['back', 'sprint']],
  [PAD.Y, ['interact']],
  [PAD.X, ['flip']],
  [PAD.LB, ['horn']],
  [PAD.RB, ['lookBehind']],
  [PAD.BACK, ['phone']],
  [PAD.START, ['pause']],
  [PAD.L3, ['sprint']],
  [PAD.R3, ['cameraReset', 'pov']],
  [PAD.UP, ['up']],
  [PAD.DOWN, ['down']],
  [PAD.LEFT, ['left']],
  [PAD.RIGHT, ['right']],
];

export class Input {
  /** Movement / steering, -1..1. moveY > 0 means forward. */
  moveX = 0;
  moveY = 0;
  /** Flight controls, -1..1: pitch + is nose up, roll + is right wing down, yaw + is nose right. */
  flightPitch = 0;
  flightRoll = 0;
  flightYaw = 0;
  /** Camera look deltas this frame (radians-ish units). */
  lookX = 0;
  lookY = 0;
  /** Vehicle pedals 0..1. */
  throttle = 0;
  brake = 0;
  lastDevice: Device = 'keyboard';
  pointerLocked = false;
  mouseSensitivity = 0.0022;
  invertY = false;

  private keys = new Set<string>();
  private down = new Set<Action>();
  private prevDown = new Set<Action>();
  private touchDown = new Set<Action>();
  private padDown = new Set<Action>();
  private mouseDX = 0;
  private mouseDY = 0;
  private touchMove = { x: 0, y: 0 };
  private touchLook = { x: 0, y: 0 };
  private touchPedals = { throttle: 0, brake: 0 };
  private queued = new Set<Action>();

  constructor(canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'Tab') e.preventDefault();
      if (KEY_BINDINGS[e.code] && e.code !== 'Escape' && document.activeElement?.tagName !== 'INPUT') e.preventDefault();
      if (!this.keys.has(e.code)) for (const a of KEY_BINDINGS[e.code] ?? []) this.queued.add(a);
      this.keys.add(e.code);
      this.lastDevice = 'keyboard';
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    canvas.addEventListener('mousedown', () => {
      if (this.lastDevice === 'touch') return;
      if (!this.pointerLocked && this.allowPointerLock) canvas.requestPointerLock?.();
    });
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === canvas;
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.pointerLocked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
      this.lastDevice = 'keyboard';
    });
    window.addEventListener('gamepadconnected', () => (this.lastDevice = 'gamepad'));
  }

  /** Set false while menus are open so clicking UI does not grab the mouse. */
  allowPointerLock = true;

  releasePointer() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  // --- Touch hooks (called by TouchControls) -------------------------------------------------
  setTouchMove(x: number, y: number) {
    this.touchMove.x = x;
    this.touchMove.y = y;
    this.lastDevice = 'touch';
  }
  addTouchLook(dx: number, dy: number) {
    this.touchLook.x += dx;
    this.touchLook.y += dy;
    this.lastDevice = 'touch';
  }
  setTouchPedals(throttle: number, brake: number) {
    this.touchPedals.throttle = throttle;
    this.touchPedals.brake = brake;
  }
  setTouchAction(a: Action, on: boolean) {
    if (on) {
      if (!this.touchDown.has(a)) this.queued.add(a);
      this.touchDown.add(a);
    } else this.touchDown.delete(a);
    this.lastDevice = 'touch';
  }
  /** Trigger a one-frame press (used by on-screen buttons). */
  tap(a: Action) {
    this.queued.add(a);
  }

  isDown(a: Action) {
    return this.down.has(a);
  }
  /** True only on the frame the action went down. */
  pressed(a: Action) {
    return this.down.has(a) && !this.prevDown.has(a);
  }

  /** Call once per frame before gameplay reads input. */
  update() {
    this.prevDown = new Set(this.down);
    this.down.clear();
    for (const code of this.keys) for (const a of KEY_BINDINGS[code] ?? []) this.down.add(a);
    for (const a of this.touchDown) this.down.add(a);
    // Queued presses guarantee a quick tap is never missed between frames.
    for (const a of this.queued) {
      this.down.add(a);
      this.prevDown.delete(a);
    }
    this.queued.clear();

    const k = (c: string) => (this.keys.has(c) ? 1 : 0);
    let mx = k('KeyD') - k('KeyA');
    let my = k('KeyW') - k('KeyS');
    if (!mx && !my) {
      mx = k('ArrowRight') - k('ArrowLeft');
      my = k('ArrowUp') - k('ArrowDown');
    }
    // Flight: arrows fly (down pulls the nose up), A/D roll, Comma and Period (or the arrows' left/right) yaw.
    let fPitch = k('ArrowDown') - k('ArrowUp');
    let fRoll = k('KeyD') - k('KeyA');
    let fYaw = k('ArrowRight') - k('ArrowLeft') || k('Period') - k('Comma');
    let throttle = k('KeyW') || k('ArrowUp') ? 1 : 0;
    let brake = k('KeyS') || k('ArrowDown') ? 1 : 0;

    let lx = this.mouseDX * this.mouseSensitivity;
    let ly = this.mouseDY * this.mouseSensitivity;
    this.mouseDX = this.mouseDY = 0;

    // Gamepad.
    this.padDown.clear();
    const pads = navigator.getGamepads?.() ?? [];
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      const dz = (v: number, d = 0.18) => (Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d));
      const ax = dz(pad.axes[0] ?? 0), ay = dz(pad.axes[1] ?? 0);
      const rx = dz(pad.axes[2] ?? 0), ry = dz(pad.axes[3] ?? 0);
      const rt = pad.buttons[PAD.RT]?.value ?? 0, lt = pad.buttons[PAD.LT]?.value ?? 0;
      const anyInput = ax || ay || rx || ry || rt > 0.1 || lt > 0.1 || pad.buttons.some((b) => b.pressed);
      if (anyInput) this.lastDevice = 'gamepad';
      if (ax || ay) { mx = ax; my = -ay; }
      if (Math.abs(ax) > Math.abs(fRoll)) fRoll = ax;
      if (Math.abs(ay) > Math.abs(fPitch)) fPitch = ay;
      lx += rx * 0.05;
      ly += ry * 0.04;
      if (rt > 0.05) throttle = Math.max(throttle, rt);
      if (lt > 0.05) brake = Math.max(brake, lt);
      for (const [btn, actions] of PAD_BINDINGS) {
        if (pad.buttons[btn]?.pressed) for (const a of actions) this.down.add(a);
      }
    }

    // Touch.
    if (this.touchMove.x || this.touchMove.y) {
      mx = this.touchMove.x;
      my = this.touchMove.y;
      fRoll = this.touchMove.x;
      fPitch = -this.touchMove.y;
    }
    if (this.touchPedals.throttle || this.touchPedals.brake) {
      throttle = Math.max(throttle, this.touchPedals.throttle);
      brake = Math.max(brake, this.touchPedals.brake);
    } else if (this.lastDevice === 'touch') {
      // On touch the joystick's vertical axis doubles as the pedals.
      throttle = Math.max(throttle, clamp(this.touchMove.y, 0, 1));
      brake = Math.max(brake, clamp(-this.touchMove.y, 0, 1));
    }
    lx += this.touchLook.x * 0.006;
    ly += this.touchLook.y * 0.006;
    this.touchLook.x = this.touchLook.y = 0;

    const len = Math.hypot(mx, my);
    if (len > 1) { mx /= len; my /= len; }
    this.moveX = mx;
    this.moveY = my;
    this.flightPitch = clamp(fPitch, -1, 1);
    this.flightRoll = clamp(fRoll, -1, 1);
    this.flightYaw = clamp(fYaw, -1, 1);
    this.lookX = lx;
    this.lookY = this.invertY ? -ly : ly;
    this.throttle = throttle;
    this.brake = brake;
  }
}

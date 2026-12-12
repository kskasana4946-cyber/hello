import './style.css';
import * as THREE from 'three';
import { Game } from './core/Game';

const statusEl = document.getElementById('boot-status')!;
const barEl = document.getElementById('boot-bar-fill')!;
const bootEl = document.getElementById('boot')!;

function progress(msg: string, f: number) {
  statusEl.textContent = msg;
  barEl.style.width = `${Math.round(f * 100)}%`;
}

/**
 * QA hooks (?qa=1 or the dev server only). The threejs-qa-release canvas inspector's contract:
 * named scenes (`setState` resolves once the scene has settled), a screenshot freeze, and renderer
 * diagnostics. They exist from the first moment, since the city takes a while to load.
 */
const QA = new URLSearchParams(location.search).has('qa') || import.meta.env.DEV;
let resolveGame: (g: Game) => void = () => {};
const gameReady = new Promise<Game>((res) => { resolveGame = res; });
if (QA) {
  const w = window as unknown as Record<string, unknown>;
  const frames = (n: number) => new Promise<void>((res) => {
    const tick = () => (--n <= 0 ? res() : requestAnimationFrame(tick));
    requestAnimationFrame(tick);
  });
  w.__THREE_GAME_TEST_HOOKS__ = {
    async setState(name: string) {
      const game = await gameReady;
      const ack = game.debugScene(name);
      // Let the world run a little: traffic and people stream in, the reflection probe shoots all
      // six faces, shadows and the auto exposure settle.
      await frames(14);
      return ack;
    },
    async setPausedForScreenshot(paused: boolean) {
      (await gameReady).qaFrozen = paused;
    },
  };
  Object.defineProperty(w, '__THREE_GAME_DIAGNOSTICS__', { get: () => (w.__harborVale as Game | undefined)?.debugDiagnostics() ?? null, configurable: true });
}

async function boot() {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const ui = document.getElementById('ui-root')!;
  try {
    const game = await Game.create(canvas, ui, progress);
    bootEl.classList.add('done');
    setTimeout(() => bootEl.remove(), 600);
    game.start();
    if (QA) {
      (window as unknown as { __harborVale: Game; __THREE: typeof THREE }).__harborVale = game;
      (window as unknown as { __THREE: typeof THREE }).__THREE = THREE; // for QA profiling scripts
      resolveGame(game);
    }
  } catch (err) {
    console.error(err);
    statusEl.textContent = 'Harbor Vale could not start: ' + (err instanceof Error ? err.message : String(err)) + '. A WebGL2 and WebAssembly capable browser is required.';
    statusEl.classList.add('error');
  }
}

void boot();

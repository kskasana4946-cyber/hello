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

async function boot() {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const ui = document.getElementById('ui-root')!;
  try {
    const game = await Game.create(canvas, ui, progress);
    bootEl.classList.add('done');
    setTimeout(() => bootEl.remove(), 600);
    game.start();
    if (new URLSearchParams(location.search).has('qa') || import.meta.env.DEV) {
      (window as unknown as { __harborVale: Game; __THREE: typeof THREE }).__harborVale = game;
      (window as unknown as { __THREE: typeof THREE }).__THREE = THREE; // for QA profiling scripts
    }
  } catch (err) {
    console.error(err);
    statusEl.textContent = 'Harbor Vale could not start: ' + (err instanceof Error ? err.message : String(err)) + '. A WebGL2 and WebAssembly capable browser is required.';
    statusEl.classList.add('error');
  }
}

void boot();

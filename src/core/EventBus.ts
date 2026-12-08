/** Minimal typed event bus used to decouple gameplay systems from UI and audio. */
export interface GameEvents {
  toast: { text: string; kind?: 'info' | 'cash' | 'warn' | 'good' };
  cash: { amount: number; total: number };
  wantedChanged: { stars: number; previous: number };
  crash: { impact: number; position: { x: number; y: number; z: number } };
  pedHit: { speed: number };
  vehicleEntered: { police: boolean };
  vehicleExited: Record<string, never>;
  objective: { text: string };
  missionFailed: { reason: string };
  chapterComplete: { chapter: number };
  busted: Record<string, never>;
  downed: Record<string, never>;
  phoneRing: { caller: string };
  saved: Record<string, never>;
  interiorEntered: { id: string };
  interiorExited: { id: string };
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private handlers = new Map<keyof GameEvents, Set<Handler<unknown>>>();

  on<K extends keyof GameEvents>(type: K, handler: Handler<GameEvents[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(handler as Handler<unknown>);
    return () => set!.delete(handler as Handler<unknown>);
  }

  emit<K extends keyof GameEvents>(type: K, payload: GameEvents[K]): void {
    const set = this.handlers.get(type);
    if (!set) return;
    for (const h of set) h(payload);
  }
}

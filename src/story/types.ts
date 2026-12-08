import type { HumanoidLook } from '../player/Humanoid';
import type { CarKind } from '../vehicles/Car';

export type Speaker = 'Mara' | 'Juno' | 'Teo' | 'Ines' | 'Unknown' | 'Silas' | 'Dispatch' | 'Narrator' | 'Receptionist';

export interface Choice {
  text: string;
  /** Short hint about the consequence, shown under the choice. */
  hint?: string;
  effect: (h: StoryHost) => void;
  /** Lines spoken right after picking this choice. */
  then?: Line[];
}

export interface Line {
  who: Speaker;
  text: string;
  choices?: Choice[];
}

export type Goal =
  /** `inside`: the point is in that interior (interiorPoint gives its x/z); otherwise it is outdoors. */
  | { type: 'reach'; x: number; z: number; radius: number; mode?: 'foot' | 'vehicle' | 'any'; inside?: string }
  | { type: 'enterVehicle'; tag: string }
  | { type: 'interact'; x: number; z: number; radius: number; prompt: string; inside?: string }
  | { type: 'loseWanted' }
  /**
   * Follow a story car to the end of its route: lose it (further than `far`) or sit on its bumper
   * (closer than `near` for a few seconds) and the driver notices. Fails the objective.
   */
  | { type: 'tail'; tag: string; near: number; far: number }
  | { type: 'custom'; check: (h: StoryHost) => boolean; marker?: { x: number; z: number } };

export interface CheckpointSpawn {
  x: number;
  z: number;
  heading: number;
  car?: { tag: string; kind: CarKind; x: number; z: number; heading: number };
  /** Start the retry inside the tagged car. */
  inCar?: boolean;
  carrying?: boolean;
  /** Start the retry inside this interior (x/z from interiorPoint). */
  inside?: string;
}

export type Step =
  | { kind: 'title'; title: string; sub?: string; seconds: number }
  | { kind: 'say'; lines: Line[]; mode?: 'talk' | 'radio' }
  | { kind: 'objective'; text: string; goal: Goal; timeLimit?: number; failText?: string; hint?: string }
  | { kind: 'do'; run: (h: StoryHost) => void }
  | { kind: 'wait'; seconds: number }
  | { kind: 'checkpoint'; id: string; spawn: CheckpointSpawn }
  /** Put Mara somewhere (start of a chapter that opens indoors or across town). */
  | { kind: 'spawn'; spawn: CheckpointSpawn }
  | { kind: 'branch'; when: (h: StoryHost) => boolean; then: Step[]; else?: Step[] };

export interface Chapter {
  number: number;
  act: 1 | 2 | 3;
  title: string;
  synopsis: string;
  steps: Step[];
  /** End-of-chapter recap, written from the choices made. */
  summary?: (flags: StoryHost['flags']) => string;
}

/** What scripts are allowed to do to the game. Implemented by Game. */
export interface StoryHost {
  flags: Record<string, string | number | boolean>;
  alignment: { protect: number; cashout: number; expose: number };
  playerPos(): { x: number; y: number; z: number };
  vehicleTag(): string | null;
  onFoot(): boolean;
  wantedStars(): number;
  setWanted(stars: number, lockUntilObjective?: boolean): void;
  addCash(amount: number, reason: string): void;
  setCarrying(on: boolean): void;
  ensureCar(tag: string, kind: CarKind, x: number, z: number, heading: number): void;
  /** Place a story character; `inside` puts them in that interior (x/z from interiorPoint). */
  setNpc(id: string, x: number, z: number, heading: number, look: HumanoidLook, inside?: string): void;
  /** The interior Mara is in, if any. */
  insideId(): string | null;
  removeNpc(id: string): void;
  phoneRing(caller: string): void;
  message(from: string, text: string): void;
  toast(text: string, kind?: 'info' | 'cash' | 'warn' | 'good'): void;
  completeChapter(n: number): void;
  /** Send a story car along the road network to a point (it stops there). */
  driveCar(tag: string, x: number, z: number, cruise?: number): void;
  carArrived(tag: string): boolean;
  /** Metres from the player to a story car (Infinity if it is gone). */
  carDistance(tag: string): number;
  removeCar(tag: string): void;
  setHour(hour: number): void;
  setWeather(w: 'clear' | 'cloudy' | 'rain' | 'fog'): void;
}

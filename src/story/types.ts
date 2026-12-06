import type { HumanoidLook } from '../player/Humanoid';
import type { CarKind } from '../vehicles/Car';

export type Speaker = 'Mara' | 'Juno' | 'Teo' | 'Ines' | 'Unknown' | 'Silas' | 'Dispatch' | 'Narrator';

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
  | { type: 'reach'; x: number; z: number; radius: number; mode?: 'foot' | 'vehicle' | 'any' }
  | { type: 'enterVehicle'; tag: string }
  | { type: 'interact'; x: number; z: number; radius: number; prompt: string }
  | { type: 'loseWanted' }
  | { type: 'custom'; check: (h: StoryHost) => boolean; marker?: { x: number; z: number } };

export interface CheckpointSpawn {
  x: number;
  z: number;
  heading: number;
  car?: { tag: string; kind: CarKind; x: number; z: number; heading: number };
  /** Start the retry inside the tagged car. */
  inCar?: boolean;
  carrying?: boolean;
}

export type Step =
  | { kind: 'title'; title: string; sub?: string; seconds: number }
  | { kind: 'say'; lines: Line[]; mode?: 'talk' | 'radio' }
  | { kind: 'objective'; text: string; goal: Goal; timeLimit?: number; failText?: string; hint?: string }
  | { kind: 'do'; run: (h: StoryHost) => void }
  | { kind: 'wait'; seconds: number }
  | { kind: 'checkpoint'; id: string; spawn: CheckpointSpawn }
  | { kind: 'branch'; when: (h: StoryHost) => boolean; then: Step[]; else?: Step[] };

export interface Chapter {
  number: number;
  act: 1 | 2 | 3;
  title: string;
  synopsis: string;
  steps: Step[];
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
  setNpc(id: string, x: number, z: number, heading: number, look: HumanoidLook): void;
  removeNpc(id: string): void;
  phoneRing(caller: string): void;
  message(from: string, text: string): void;
  toast(text: string, kind?: 'info' | 'cash' | 'warn' | 'good'): void;
  completeChapter(n: number): void;
}

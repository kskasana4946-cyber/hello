import type * as THREE from 'three';
import type { CarShape } from './CarModel';

/**
 * What the rest of the game needs from anything Mara can drive or fly: cars and planes both
 * live in the vehicle manager, take part in the fixed-step physics loop, get hit, get parked,
 * and show up for traffic, pedestrians and the police as an obstacle with a footprint.
 */
export interface Vehicle {
  readonly kind: 'car' | 'plane';
  readonly spec: { kind: string; name: string; shape: CarShape; mass: number };
  readonly visual: { root: THREE.Object3D };
  readonly position: THREE.Vector3;
  readonly quaternion: THREE.Quaternion;
  readonly velocity: THREE.Vector3;
  readonly forward: THREE.Vector3;
  /** Signed speed along the nose, m/s. */
  speed: number;
  health: number;
  occupied: boolean;
  isPlayerCar: boolean;
  tag: string;
  removed: boolean;
  /** Driver inputs (planes read throttle and brake for taxiing; flight controls are their own). */
  throttle: number;
  brake: number;
  steer: number;
  handbrake: number;
  sirenOn: boolean;
  headlightsOn: boolean;
  /** Strongest impact (delta-v, m/s) in the last physics step. */
  impact: number;
  readonly isPolice: boolean;
  readonly heading: number;
  readonly rpm: number;
  readonly gear: number;
  readonly upsideDown: boolean;
  readonly renderPosition: THREE.Vector3;
  prePhysics(dt: number): void;
  postPhysics(dt: number): void;
  interpolate(alpha: number): void;
  reset(pos?: THREE.Vector3, heading?: number): void;
  teleport(pos: THREE.Vector3, heading: number): void;
  addImpulse(impulse: THREE.Vector3): void;
  dispose(): void;
}

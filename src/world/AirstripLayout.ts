/**
 * Bhiwadi Flying Club airstrip: where it is and what it covers. Kept free of rendering code so
 * the city builder, street life, the minimap and gameplay can all ask "is this the airfield?".
 *
 * The strip lies on open scrubland at the south edge of town, clear of every OSM road, building
 * and pond (checked against the baked data). Positions are given in the runway's own frame:
 * `along` runs down the centreline towards the east end, `across` is positive on the north side
 * (towards town), where the apron, hangar and clubhouse are.
 */

/** Runway centre (world metres). */
export const RUNWAY_X = -640;
export const RUNWAY_Z = 1815;
/** Rotation about +Y of the eastbound runway direction (0 = facing +Z). */
export const RUNWAY_HEADING = (84 * Math.PI) / 180;
export const RUNWAY_LENGTH = 1000;
export const RUNWAY_WIDTH = 30;

const UX = Math.sin(RUNWAY_HEADING), UZ = Math.cos(RUNWAY_HEADING);
/** Unit vector across the runway, pointing north (towards town). */
const VX = UZ, VZ = -UX;

/** World position of a point given in the runway frame. */
export function stripPoint(along: number, across: number) {
  return { x: RUNWAY_X + UX * along + VX * across, z: RUNWAY_Z + UZ * along + VZ * across };
}

/** Runway-frame coordinates of a world point. */
export function stripLocal(x: number, z: number) {
  const dx = x - RUNWAY_X, dz = z - RUNWAY_Z;
  return { along: dx * UX + dz * UZ, across: dx * VX + dz * VZ };
}

export interface StripRect { a0: number; a1: number; c0: number; c1: number }

/** Paved and cleared areas, in the runway frame. */
export const STRIP = {
  runway: { a0: -RUNWAY_LENGTH / 2, a1: RUNWAY_LENGTH / 2, c0: -RUNWAY_WIDTH / 2, c1: RUNWAY_WIDTH / 2 },
  /** Graded strip around the runway: nothing taller than a runway light stands on it. */
  cleared: { a0: -RUNWAY_LENGTH / 2 - 60, a1: RUNWAY_LENGTH / 2 + 60, c0: -45, c1: 45 },
  taxiway: { a0: -442, a1: -426, c0: RUNWAY_WIDTH / 2 - 1, c1: 47 },
  apron: { a0: -462, a1: -296, c0: 46, c1: 112 },
  /** Service road from the apron to the main road on the west side. */
  access: { a0: -548, a1: -460, c0: 66, c1: 77 },
} satisfies Record<string, StripRect>;

/** Buildings on the apron (runway frame, footprint and height). */
export const HANGAR = { a0: -452, a1: -410, c0: 80, c1: 110, h: 9 };
export const CLUBHOUSE = { a0: -398, a1: -380, c0: 92, c1: 108, h: 7 };

/** Where the club's planes are parked: nose towards the runway. */
export const PLANE_STANDS: { along: number; across: number }[] = [
  { along: -372, across: 68 },
  { along: -345, across: 68 },
  { along: -318, across: 68 },
];

/** Heading (rotation about +Y) of a plane parked on the apron, nose to the runway. */
export const STAND_HEADING = Math.atan2(-VX, -VZ);

/** Start of the take-off run for runway 10 (eastbound), a little past the threshold markings. */
export function lineUpPoint() {
  return { ...stripPoint(-RUNWAY_LENGTH / 2 + 70, 0), heading: RUNWAY_HEADING };
}

/** True when (x, z) is on the airfield (plus `margin` metres): keep trees, scrub and clutter off it. */
export function inAirfield(x: number, z: number, margin = 0) {
  const { along, across } = stripLocal(x, z);
  for (const r of [STRIP.cleared, STRIP.apron, STRIP.access, STRIP.taxiway]) {
    if (along > r.a0 - margin && along < r.a1 + margin && across > r.c0 - margin && across < r.c1 + margin) return true;
  }
  return false;
}

/** World corners of a runway-frame rectangle (for drawing it on maps). */
export function rectCorners(r: StripRect) {
  return [stripPoint(r.a0, r.c0), stripPoint(r.a1, r.c0), stripPoint(r.a1, r.c1), stripPoint(r.a0, r.c1)];
}

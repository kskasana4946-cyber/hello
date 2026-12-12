import type { Chapter } from './types';
import { chapter01 } from './chapters/chapter01';
import { chapter02 } from './chapters/chapter02';
import { chapter03 } from './chapters/chapter03';

/** The full campaign outline. Chapters 1 to 3 are playable in this build. */
export interface ChapterOutline {
  number: number;
  act: 1 | 2 | 3;
  title: string;
  synopsis: string;
  playable?: Chapter;
}

/** A playable chapter's outline. The chapter is built when first read, after the map has loaded. */
const playable = (outline: Pick<ChapterOutline, 'number' | 'act' | 'title'>, chapter: () => Chapter): ChapterOutline => ({
  ...outline,
  get synopsis() { return chapter().synopsis; },
  get playable() { return chapter(); },
});

export const CAMPAIGN: ChapterOutline[] = [
  playable({ number: 1, act: 1, title: 'Wrong Package' }, chapter01),
  playable({ number: 2, act: 1, title: 'Night Shift' }, chapter02),
  playable({ number: 3, act: 1, title: 'Second Signature' }, chapter03),
  { number: 4, act: 1, title: 'Quarry Road', synopsis: 'A run out to the Aravalli quarries reveals where the ledgers were printed.' },
  { number: 5, act: 2, title: 'Ballast', synopsis: 'Silas Crane recruits Mara for "clean" deliveries. Every route passes a police checkpoint.' },
  { number: 6, act: 2, title: 'Night Market', synopsis: 'Undercover detective Ines Varga asks Mara to wear a wire at the freight auction.' },
  { number: 7, act: 2, title: 'Runway Lights', synopsis: 'A cargo plane at Vale Airfield is loaded with something the manifests call fish.' },
  { number: 8, act: 2, title: 'Burned Route', synopsis: 'The depot is torched. Mara must choose who she can still trust.' },
  { number: 9, act: 3, title: 'Storm Warning', synopsis: 'A dust storm shuts the highway. Crane moves the last shipment while the city is blind.' },
  { number: 10, act: 3, title: 'Council Floor', synopsis: 'Mara walks evidence into City Hall, or sells it in the car park outside.' },
  { number: 11, act: 3, title: 'Breakwater', synopsis: 'A chase across the highway, the hills and the industrial area as every faction closes in.' },
  { number: 12, act: 3, title: 'Last Delivery', synopsis: 'One final package. Where Mara takes it decides how Bhiwadi remembers her.' },
];

export const ENDINGS = {
  protect: { title: 'City Light', text: 'Mara hands the ledgers to the anti-corruption bureau and keeps the city running. Quietly, things get better.' },
  cashout: { title: 'Clean Exit', text: 'Mara takes Crane\'s money and the morning train. Bhiwadi goes on without her, and without changing.' },
  expose: { title: 'Front Page', text: 'Every name goes public at once. The council falls, the industrial area shuts for a week, and the truth stays out.' },
} as const;

export type Alignment = keyof typeof ENDINGS;

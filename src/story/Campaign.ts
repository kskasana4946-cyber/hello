import type { Chapter } from './types';
import { chapter01 } from './chapters/chapter01';

/** The full campaign outline. Only Chapter 1 is playable in this slice. */
export interface ChapterOutline {
  number: number;
  act: 1 | 2 | 3;
  title: string;
  synopsis: string;
  playable?: Chapter;
}

export const CAMPAIGN: ChapterOutline[] = [
  { number: 1, act: 1, title: 'Wrong Package', synopsis: chapter01.synopsis, playable: chapter01 },
  { number: 2, act: 1, title: 'Low Tide', synopsis: 'Mara traces "Halvorsen Freight" to a shell company and a night shift at the container yard.' },
  { number: 3, act: 1, title: 'Second Signature', synopsis: 'A city council aide offers Mara a deal. Juno is followed home from the depot.' },
  { number: 4, act: 1, title: 'Gull Rock', synopsis: 'A boat run to the lighthouse island reveals where the ledgers were printed.' },
  { number: 5, act: 2, title: 'Ballast', synopsis: 'Silas Crane recruits Mara for "clean" deliveries. Every route passes a police checkpoint.' },
  { number: 6, act: 2, title: 'Night Market', synopsis: 'Undercover detective Ines Varga asks Mara to wear a wire at the harbor auction.' },
  { number: 7, act: 2, title: 'Runway Lights', synopsis: 'A cargo plane at Vale Airfield is loaded with something the manifests call fish.' },
  { number: 8, act: 2, title: 'Burned Route', synopsis: 'The depot is torched. Mara must choose who she can still trust.' },
  { number: 9, act: 3, title: 'Storm Warning', synopsis: 'A storm closes the harbor. Crane moves the last shipment while the city is blind.' },
  { number: 10, act: 3, title: 'Council Floor', synopsis: 'Mara walks evidence into City Hall, or sells it in the car park outside.' },
  { number: 11, act: 3, title: 'Breakwater', synopsis: 'A chase across the highway, the hills and the harbor as every faction closes in.' },
  { number: 12, act: 3, title: 'Last Delivery', synopsis: 'One final package. Where Mara takes it decides how Harbor Vale remembers her.' },
];

export const ENDINGS = {
  protect: { title: 'Harbor Light', text: 'Mara hands the ledgers to the harbor commission and keeps the city running. Quietly, things get better.' },
  cashout: { title: 'Clean Exit', text: 'Mara takes Crane\'s money and the morning ferry. Harbor Vale goes on without her, and without changing.' },
  expose: { title: 'Front Page', text: 'Every name goes public at once. The council falls, the harbor burns for a week, and the truth stays out.' },
} as const;

export type Alignment = keyof typeof ENDINGS;

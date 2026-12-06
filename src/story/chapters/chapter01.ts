import { LOCATIONS as L } from '../../world/CityLayout';
import type { Chapter, Step } from '../types';

const TEO = { skin: 0x8d5524, top: 0x4d5656, bottom: 0x1c2833, hair: 0x111111, hat: 0xd35400 };
const INES = { skin: 0xe0ac69, top: 0x1f618d, bottom: 0x283747, hair: 0x5b2c0f };

const pier7Clerk = { x: L.pier7.x + 3, z: L.pier7.z + 10 };
const warehouseDock = { x: L.warehouse.x, z: L.warehouse.z + 3 };
const canneryDock = { x: L.cannery.x, z: L.cannery.z + 4 };

/** Common ending once the heat is off: head home to Hillcrest. */
const headHome: Step[] = [
  { kind: 'objective', text: 'Head home to Hillcrest Terrace', goal: { type: 'reach', x: L.apartment.x, z: L.apartment.z, radius: 7 }, hint: 'Take Central Ave north, then up Hillcrest Drive.' },
  {
    kind: 'say',
    lines: [
      { who: 'Mara', text: 'One wrong box, and suddenly half the harbor knows my name.' },
      { who: 'Mara', text: 'Tomorrow I find out who Halvorsen Freight really is.' },
    ],
  },
  { kind: 'do', run: (h) => h.completeChapter(1) },
];

export const chapter01: Chapter = {
  number: 1,
  act: 1,
  title: 'Wrong Package',
  synopsis: 'A triple-rate rush job sends Mara to the harbor with a sealed case nobody admits ordering.',
  steps: [
    { kind: 'title', title: 'Chapter 1', sub: 'Wrong Package', seconds: 3.2 },
    {
      kind: 'checkpoint', id: 'c1-depot',
      spawn: { x: -300, z: -50, heading: 0, car: { tag: 'courier', kind: 'courier', x: L.depotCar.x, z: L.depotCar.z, heading: L.depotCar.heading! } },
    },
    { kind: 'do', run: (h) => h.ensureCar('courier', 'courier', L.depotCar.x, L.depotCar.z, L.depotCar.heading!) },
    {
      kind: 'say', mode: 'talk',
      lines: [
        { who: 'Juno', text: 'Mara! Tell me you are at the depot.' },
        { who: 'Mara', text: 'Standing right outside, Juno. Coffee in one hand, keys in the other.' },
        { who: 'Juno', text: 'Rush job just landed. Sealed case, pickup at Saltmarket Warehouse on the harbor, drop at Pier 7.' },
        { who: 'Juno', text: 'Client is paying triple.' },
        { who: 'Mara', text: 'Triple? Who pays triple for a box?' },
        { who: 'Juno', text: 'People who do not want questions. Take the hatchback. And Mara, no detours.' },
      ],
    },
    { kind: 'objective', text: 'Get in your courier hatchback', goal: { type: 'enterVehicle', tag: 'courier' }, hint: 'Walk to the car and press E (Y on a gamepad).' },
    { kind: 'objective', text: 'Drive to Saltmarket Warehouse', goal: { type: 'reach', x: L.warehouse.x, z: L.warehouse.z - 6, radius: 14 }, hint: 'Follow the yellow marker on the minimap.' },
    { kind: 'do', run: (h) => h.setNpc('teo', warehouseDock.x + 2, warehouseDock.z + 1, Math.PI, TEO) },
    { kind: 'objective', text: 'Collect the case from the loading dock', goal: { type: 'interact', x: warehouseDock.x, z: warehouseDock.z, radius: 3.2, prompt: 'Collect the case' }, hint: 'Get out of the car and walk to the dock.' },
    { kind: 'do', run: (h) => h.setCarrying(true) },
    {
      kind: 'say',
      lines: [
        { who: 'Teo', text: 'You are the courier? Sign nothing, see nothing.' },
        { who: 'Teo', text: 'Pier 7, end of the dock. The clerk is expecting you. Clock is running.' },
        { who: 'Mara', text: 'Friendly place.' },
      ],
    },
    {
      kind: 'checkpoint', id: 'c1-warehouse',
      spawn: { x: L.warehouse.x - 4, z: L.warehouse.z - 6, heading: Math.PI, carrying: true, inCar: true, car: { tag: 'courier', kind: 'courier', x: L.warehouse.x - 6, z: L.warehouse.z - 14, heading: Math.PI / 2 } },
    },
    {
      kind: 'objective', text: 'Deliver the case to Pier 7', timeLimit: 150, failText: 'The client would not wait. The case went back on the shelf.',
      goal: { type: 'reach', x: L.pier7.x, z: L.pier7.z, radius: 12 }, hint: 'East along Quay Road, then onto the pier.',
    },
    { kind: 'do', run: (h) => h.setNpc('ines', pier7Clerk.x + 1.5, pier7Clerk.z + 1, Math.PI, INES) },
    { kind: 'objective', text: 'Hand the case to the dock clerk', goal: { type: 'interact', x: pier7Clerk.x, z: pier7Clerk.z, radius: 3.2, prompt: 'Talk to the clerk' } },
    {
      kind: 'say',
      lines: [
        { who: 'Ines', text: 'Halvorsen Freight? There is no Halvorsen on this pier. Never has been.' },
        { who: 'Mara', text: 'Manifest says Pier 7, end of the dock.' },
        { who: 'Ines', text: 'Then the manifest is lying. Whatever that is, I do not want it near my desk.' },
      ],
    },
    { kind: 'do', run: (h) => h.phoneRing('Unknown number') },
    { kind: 'wait', seconds: 1.6 },
    {
      kind: 'say',
      lines: [
        { who: 'Unknown', text: 'Ms. Quinn. You are holding something of mine.' },
        { who: 'Mara', text: 'Then you can come sign for it.' },
        { who: 'Unknown', text: 'Bring it to the Old Cannery. Five hundred for your trouble, and we never speak again.' },
        {
          who: 'Unknown', text: 'Or open it, and learn what curiosity costs in Harbor Vale.',
          choices: [
            {
              text: '"Fine. The Old Cannery."', hint: 'Take the money. (Cash out)',
              effect: (h) => { h.flags.c1 = 'deal'; h.alignment.cashout++; },
              then: [{ who: 'Unknown', text: 'Sensible. Leave it on the loading dock and walk away.' }],
            },
            {
              text: '"It is going back to the depot."', hint: 'Keep it safe. (Protect)',
              effect: (h) => { h.flags.c1 = 'depot'; h.alignment.protect++; },
              then: [{ who: 'Unknown', text: 'Brave. Brave people in this city get very tired, very quickly.' }],
            },
            {
              text: 'Hang up and open the case.', hint: 'Find out the truth. (Expose)',
              effect: (h) => { h.flags.c1 = 'open'; h.alignment.expose++; },
              then: [
                { who: 'Mara', text: 'Ledgers. Shipping manifests. And city council seals on every page.' },
                { who: 'Ines', text: 'I did not see any of that. Go. Now.' },
              ],
            },
          ],
        },
      ],
    },
    { kind: 'do', run: (h) => h.removeNpc('teo') },
    {
      kind: 'checkpoint', id: 'c1-pier',
      spawn: { x: L.pier7.x - 2, z: L.pier7.z + 6, heading: Math.PI, carrying: true, car: { tag: 'courier', kind: 'courier', x: L.pier7.x, z: L.pier7.z - 14, heading: Math.PI } },
    },
    {
      kind: 'branch', when: (h) => h.flags.c1 === 'deal',
      then: [
        { kind: 'objective', text: 'Take the case to the Old Cannery', goal: { type: 'reach', x: L.cannery.x, z: L.cannery.z - 6, radius: 14 } },
        { kind: 'objective', text: 'Leave the case on the loading dock', goal: { type: 'interact', x: canneryDock.x, z: canneryDock.z, radius: 3.2, prompt: 'Leave the case' } },
        { kind: 'do', run: (h) => { h.setCarrying(false); h.setWanted(2, true); } },
        {
          kind: 'say', mode: 'radio',
          lines: [
            { who: 'Mara', text: 'Sirens? You set me up!' },
            { who: 'Silas', text: 'Harbor PD raids the cannery every month. Consider it a lesson in timing.' },
            { who: 'Silas', text: 'The name is Silas Crane. Your money will be waiting, if you are.' },
          ],
        },
        { kind: 'objective', text: 'Lose the police', goal: { type: 'loseWanted' }, hint: 'Break line of sight and stay hidden until the stars fade.' },
        { kind: 'do', run: (h) => { h.addCash(500, 'Silas Crane paid up'); h.message('Silas Crane', 'Paid in full. Keep your phone on, Ms. Quinn.'); } },
      ],
      else: [
        { kind: 'do', run: (h) => h.setWanted(2, true) },
        {
          kind: 'say', mode: 'radio',
          lines: [
            { who: 'Juno', text: 'Mara, the police scanner just lit up with your plate. What did you do?' },
            { who: 'Mara', text: 'Nothing yet. That is the problem.' },
            { who: 'Juno', text: 'Shake them, then bring that case here. Back door is open.' },
          ],
        },
        { kind: 'objective', text: 'Lose the police', goal: { type: 'loseWanted' }, hint: 'Break line of sight and stay hidden until the stars fade.' },
        { kind: 'objective', text: 'Bring the case back to the depot', goal: { type: 'reach', x: L.depot.x, z: L.depot.z + 2, radius: 12 } },
        { kind: 'do', run: (h) => h.setCarrying(false) },
        {
          kind: 'branch', when: (h) => h.flags.c1 === 'open',
          then: [{
            kind: 'say',
            lines: [
              { who: 'Juno', text: 'Council seals? Mara, this is a lot bigger than a missed delivery.' },
              { who: 'Mara', text: 'Then we make copies before anyone comes looking.' },
            ],
          }],
          else: [{
            kind: 'say',
            lines: [
              { who: 'Juno', text: 'Lock it in the back office. Nobody touches it until we know who sent it.' },
              { who: 'Mara', text: 'Someone with a lot of money and no patience.' },
            ],
          }],
        },
        { kind: 'do', run: (h) => h.addCash(150, 'Delivery fee (sort of)') },
      ],
    },
    { kind: 'do', run: (h) => h.removeNpc('ines') },
    { kind: 'checkpoint', id: 'c1-home', spawn: { x: L.depot.x, z: L.depot.z + 4, heading: 0, car: { tag: 'courier', kind: 'courier', x: L.depotCar.x, z: L.depotCar.z, heading: L.depotCar.heading! } } },
    ...headHome,
  ],
};

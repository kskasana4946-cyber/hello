import type { HumanoidLook } from '../../player/Humanoid';
import { LOCATIONS as L, PLAYER_START, locPoint } from '../../world/CityLayout';
import type { Chapter, Step } from '../types';

const TEO: HumanoidLook = { crowd: 'teo', body: 'man', skin: 0x8d5524, top: 0x4d5656, bottom: 0x1c2833, hair: 0x111111, hat: 0xd35400 };
const INES: HumanoidLook = { crowd: 'ines', body: 'woman', skin: 0xe0ac69, top: 0x1f618d, bottom: 0x283747, hair: 0x5b2c0f };

/** Everything in the chapter that sits on the map, built once the map has loaded. */
function build() {
  // Story spots, placed relative to the real lots (along the road, out from the road).
  const pier7Clerk = locPoint(L.pier7, 11, 3.2);
  const inesSpot = locPoint(L.pier7, 12.6, 4.4);
  const warehouseDock = locPoint(L.warehouse, 0, 6.6);
  const teoSpot = locPoint(L.warehouse, 2, 7.6);
  const canneryDock = locPoint(L.cannery, 0, 8.4);
  /** Facing from a lot toward the road. */
  const faceRoad = (l: typeof L.depot) => Math.atan2(-l.nx, -l.nz);
  const warehouseWait = locPoint(L.warehouse, -4, 1.5);
  const pierWait = locPoint(L.pier7, -3, 1.5);
  const depotWait = locPoint(L.depot, 2, 1.5);

  const spots = { warehouseDock, pier7Clerk, canneryDock };

  /** Common ending once the heat is off: head home to Greenview Towers. */
  const headHome: Step[] = [
    { kind: 'objective', text: 'Head home to Greenview Towers', goal: { type: 'reach', x: L.apartment.x, z: L.apartment.z, radius: 7 }, hint: 'Follow the yellow marker on the minimap. The tower block is south of the main road.' },
    {
      kind: 'say',
      lines: [
        { who: 'Mara', text: 'One wrong box, and suddenly half of Bhiwadi knows my name.' },
        { who: 'Mara', text: 'The clerk at Bay 7 knew more than she said. And Teo looked scared, not rude.' },
        { who: 'Mara', text: 'Tomorrow I find out who Halvorsen Freight really is.' },
      ],
    },
    { kind: 'do', run: (h) => h.completeChapter(1) },
  ];

  const chapter: Chapter = {
    number: 1,
    act: 1,
    title: 'Wrong Package',
    synopsis: 'A triple-rate rush job sends Mara into the industrial area with a sealed case nobody admits ordering.',
    summary: (f) =>
      f.c1 === 'deal' ? 'You handed the case to Silas Crane and walked away $500 richer. The dye works raid was no accident, and Crane now knows exactly how useful you are.'
        : f.c1 === 'open' ? 'You opened the case: council seals, shipping ledgers, and now a target on your back. Juno is making copies.'
          : 'You kept the case out of Silas Crane\'s hands. It sits in the depot\'s back office, and somebody is going to come looking for it.',
    steps: [
      { kind: 'title', title: 'Chapter 1', sub: 'Wrong Package', seconds: 3.2 },
      {
        kind: 'checkpoint', id: 'c1-depot',
        spawn: { x: PLAYER_START.x, z: PLAYER_START.z, heading: PLAYER_START.heading, car: { tag: 'courier', kind: 'courier', x: L.depotCar.x, z: L.depotCar.z, heading: L.depotCar.heading! } },
      },
      { kind: 'do', run: (h) => h.ensureCar('courier', 'courier', L.depotCar.x, L.depotCar.z, L.depotCar.heading!) },
      {
        kind: 'say', mode: 'talk',
        lines: [
          { who: 'Juno', text: 'Mara! Tell me you are at the depot and not stuck behind a tractor on the bypass again.' },
          { who: 'Mara', text: 'Standing right outside, Juno. Chai in one hand, keys in the other.' },
          { who: 'Juno', text: 'Rush job just landed. Sealed case, pickup at Saltmarket Logistics in the industrial area, drop at the Bay 7 freight yard.' },
          { who: 'Juno', text: 'Client is paying triple. Cash. Already in the drawer.' },
          { who: 'Mara', text: 'Triple? Three more runs like that and the bank stops calling about the hatchback.' },
          { who: 'Mara', text: 'So who pays triple for a box?' },
          { who: 'Juno', text: 'People who do not want questions. Take the car, keep left, and Mara: no detours. I mean it this time.' },
        ],
      },
      { kind: 'objective', text: 'Get in your courier hatchback', goal: { type: 'enterVehicle', tag: 'courier' }, hint: 'Walk to the car and press E (Y on a gamepad).' },
      { kind: 'objective', text: 'Drive to Saltmarket Warehouse', goal: { type: 'reach', x: L.warehouse.x, z: L.warehouse.z, radius: 14 }, hint: 'Follow the yellow marker on the minimap. Traffic keeps left.' },
      { kind: 'do', run: (h) => h.setNpc('teo', teoSpot.x, teoSpot.z, faceRoad(L.warehouse), TEO) },
      { kind: 'objective', text: 'Collect the case from the loading dock', goal: { type: 'interact', x: warehouseDock.x, z: warehouseDock.z, radius: 3.2, prompt: 'Collect the case' }, hint: 'Get out of the car and walk to the dock.' },
      { kind: 'do', run: (h) => h.setCarrying(true) },
      {
        kind: 'say',
        lines: [
          { who: 'Teo', text: 'You are the courier? Good. Sign nothing, see nothing.' },
          { who: 'Mara', text: 'No paperwork? Juno will love that.' },
          { who: 'Teo', text: 'Bay 7, past the factories. The clerk at the gate is expecting you. Clock is running, and the man who pays for this does not like late.' },
          { who: 'Mara', text: 'Friendly place.' },
          { who: 'Teo', text: 'It was, once. Go.' },
        ],
      },
      {
        kind: 'checkpoint', id: 'c1-warehouse',
        spawn: { x: warehouseWait.x, z: warehouseWait.z, heading: faceRoad(L.warehouse), carrying: true, inCar: true, car: { tag: 'courier', kind: 'courier', x: L.warehouse.carX, z: L.warehouse.carZ, heading: L.warehouse.heading } },
      },
      {
        kind: 'objective', text: 'Deliver the case to the Bay 7 freight yard', timeLimit: 170, failText: 'The client would not wait. The case went back on the shelf.',
        goal: { type: 'reach', x: L.pier7.x, z: L.pier7.z, radius: 12 }, hint: 'Head north through the industrial area. Main roads are faster.',
      },
      { kind: 'do', run: (h) => h.setNpc('ines', inesSpot.x, inesSpot.z, faceRoad(L.pier7), INES) },
      { kind: 'objective', text: 'Hand the case to the gate clerk', goal: { type: 'interact', x: pier7Clerk.x, z: pier7Clerk.z, radius: 3.2, prompt: 'Talk to the clerk' } },
      {
        kind: 'say',
        lines: [
          { who: 'Ines', text: 'Halvorsen Freight? There is no Halvorsen in this yard. Never has been.' },
          { who: 'Mara', text: 'Manifest says Bay 7, gate two. Triple rate. Somebody wanted it here badly.' },
          { who: 'Ines', text: 'Then the manifest is lying.' },
          { who: 'Narrator', text: 'The clerk glances up at the yard camera, then lowers her voice.' },
          { who: 'Ines', text: 'Whatever that is, I do not want it near my desk. And neither should you.' },
        ],
      },
      { kind: 'do', run: (h) => h.phoneRing('Unknown number') },
      { kind: 'wait', seconds: 1.6 },
      {
        kind: 'say',
        lines: [
          { who: 'Unknown', text: 'Ms. Quinn. You are holding something of mine.' },
          { who: 'Mara', text: 'Then you can come sign for it.' },
          { who: 'Unknown', text: 'Bring it to the Old Dye Works, RIICO Phase III. Five hundred for your trouble, and we never speak again.' },
          {
            who: 'Unknown', text: 'Or open it, and learn what curiosity costs in this town.',
            choices: [
              {
                text: '"Fine. The Old Dye Works."', hint: 'Take the money. (Cash out)',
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
        spawn: { x: pierWait.x, z: pierWait.z, heading: faceRoad(L.pier7), carrying: true, car: { tag: 'courier', kind: 'courier', x: L.pier7.carX, z: L.pier7.carZ, heading: L.pier7.heading } },
      },
      {
        kind: 'branch', when: (h) => h.flags.c1 === 'deal',
        then: [
          { kind: 'objective', text: 'Take the case to the Old Dye Works', goal: { type: 'reach', x: L.cannery.x, z: L.cannery.z, radius: 14 } },
          { kind: 'objective', text: 'Leave the case on the loading dock', goal: { type: 'interact', x: canneryDock.x, z: canneryDock.z, radius: 3.2, prompt: 'Leave the case' } },
          { kind: 'do', run: (h) => { h.setCarrying(false); h.setWanted(2, true); } },
          {
            kind: 'say', mode: 'radio',
            lines: [
              { who: 'Mara', text: 'Sirens? You set me up!' },
              { who: 'Silas', text: 'The police raid that dye works every month. Consider it a lesson in timing.' },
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
          { kind: 'objective', text: 'Bring the case back to the depot', goal: { type: 'reach', x: L.depot.x, z: L.depot.z, radius: 12 } },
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
      { kind: 'checkpoint', id: 'c1-home', spawn: { x: depotWait.x, z: depotWait.z, heading: faceRoad(L.depot), car: { tag: 'courier', kind: 'courier', x: L.depotCar.x, z: L.depotCar.z, heading: L.depotCar.heading! } } },
      ...headHome,
    ],
  };

  return { chapter, spots };
}

let built: ReturnType<typeof build> | undefined;
/** Chapter 1. Built on first use: its spots are placed on the city map, which loads while the game starts. */
export const chapter01 = (): Chapter => (built ??= build()).chapter;
/** Story spots, exposed for automated QA. */
export const chapter1Spots = () => (built ??= build()).spots;

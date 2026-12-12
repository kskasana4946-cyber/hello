import type { HumanoidLook } from '../../player/Humanoid';
import { LOCATIONS as L, locPoint } from '../../world/CityLayout';
import { interiorPoint } from '../../world/Interiors';
import type { Chapter, Line } from '../types';

const INES: HumanoidLook = { crowd: 'ines', body: 'woman', skin: 0xe0ac69, top: 0x2c3e50, bottom: 0x1b2631, hair: 0x5b2c0f };

/** Everything in the chapter that sits on the map, built once the map has loaded. */
function build() {
  const faceRoad = (l: typeof L.depot) => Math.atan2(-l.nx, -l.nz);

  // Places inside buildings (interior frame: x across, z in from the front door).
  const caseBoard = interiorPoint('flat', 3.5, 1.9);
  const flatStart = interiorPoint('flat', 0.6, 3.2);
  const bed = interiorPoint('flat', 2.6, 6.8);
  const junoDesk = interiorPoint('depot', 3.6, 4.5);
  const depotIn = interiorPoint('depot', 0, 2.2);
  const reception = interiorPoint('lobby', 1.5, 2.1);
  const inesCabin = interiorPoint('thana', 5.6, 4.6);
  const inesStand = interiorPoint('thana', 6.6, 6.7);
  const dyeWorksYard = locPoint(L.cannery, 4, 6);
  const dyeWorksWait = locPoint(L.cannery, -6, 1.5);

  /** In front of the SHO cabin's glass doorway, facing it (QA walks in from here). */
  const inesDoorway = { ...interiorPoint('thana', 3.0, 5.5), heading: Math.PI / 2 };
  const spots = { caseBoard, junoDesk, reception, dyeWorksYard, dyeWorksWait, inesCabin, inesDoorway, bed };

  /** Juno's briefing depends on what Mara promised Ines at the dhaba. */
  const briefing = (c2b: unknown): Line[] =>
    c2b === 'work'
      ? [
          { who: 'Juno', text: 'Your inspector called the depot landline. Very polite. Very scary.' },
          { who: 'Juno', text: 'Crane\'s office wants a courier at the Trade Centre on Alwar Bypass at eleven. A sealed dispatch order, for the van. She wants you to be that courier.' },
          { who: 'Mara', text: 'Crane hires me to carry the evidence against Crane. He really does like people who are good at not being caught.' },
        ]
      : c2b === 'press'
        ? [
            { who: 'Juno', text: 'Your newspaper friend wrote back. Photos of crates are "not a story". Paper with a councillor\'s name on it is.' },
            { who: 'Juno', text: 'And Crane\'s office booked us for a pickup at the Trade Centre at eleven. A sealed dispatch order. They do not know who you are talking to.' },
            { who: 'Mara', text: 'Then let us give the editor her paper.' },
          ]
        : [
            { who: 'Juno', text: 'You said you might sell the photos back to Crane. He beat you to it: his office booked a pickup at the Trade Centre. Eleven o\'clock, sealed dispatch order.' },
            { who: 'Juno', text: 'Either he trusts you, or he wants you where he can see you.' },
            { who: 'Mara', text: 'Or both. Men like Crane rarely pick one.' },
          ];

  const chapter: Chapter = {
    number: 3,
    act: 1,
    title: 'Second Signature',
    synopsis: 'Every Thursday the van goes to the hills. A sealed order from Crane\'s office says who allowed it.',
    summary: (f) => {
      const end =
        f.c3 === 'ines' ? 'The original order is in an evidence bag in the SHO\'s cabin, with Rawat\'s signature on it.'
          : f.c3 === 'press' ? 'The order is on an editor\'s desk. Tomorrow, Rawat\'s signature is on the front page.'
            : 'Crane bought his order back for five thousand rupees. Rawat\'s signature is safe, and so, for now, are you.';
      const yard = f.c3y === 'seen' ? 'Crane\'s men saw your face at the Dye Works.' : 'Nobody at the Dye Works saw your face.';
      return `${end} ${yard}`;
    },
    steps: [
      { kind: 'title', title: 'Chapter 3', sub: 'Second Signature', seconds: 3.2 },
      { kind: 'do', run: (h) => { h.setHour(8.4); h.setWeather('clear'); h.ensureCar('courier', 'courier', L.apartment.carX, L.apartment.carZ, L.apartment.heading); } },
      { kind: 'spawn', spawn: { x: flatStart.x, z: flatStart.z, heading: 0, inside: 'flat' } },
      {
        kind: 'checkpoint', id: 'c3-flat',
        spawn: { x: flatStart.x, z: flatStart.z, heading: 0, inside: 'flat', car: { tag: 'courier', kind: 'courier', x: L.apartment.carX, z: L.apartment.carZ, heading: L.apartment.heading } },
      },
      { kind: 'say', mode: 'talk', lines: [{ who: 'Narrator', text: 'Flat 704, Greenview Towers, UIT Sector 9. Thursday morning. The fan has been on all night and so has Mara.' }] },
      { kind: 'objective', text: 'Look at the case board', goal: { type: 'interact', x: caseBoard.x, z: caseBoard.z, radius: 1.6, prompt: 'Study the case board', inside: 'flat' }, hint: 'The board is over the desk in the bedroom.' },
      {
        kind: 'say', mode: 'talk',
        lines: [
          { who: 'Mara', text: 'Silas Crane. Bay 7, gate two. Permit seven-seven-eight-one. Aravalli Minerals.' },
          { who: 'Mara', text: 'Crane moves the stone. Somebody lets him. A permit needs two signatures: the department, and the council.' },
          { who: 'Mara', text: 'Teo said Rawat. Saying is not paper.' },
        ],
      },
      { kind: 'do', run: (h) => h.phoneRing('Juno') },
      {
        kind: 'say', mode: 'radio',
        lines: [
          { who: 'Juno', text: 'Are you awake? Come to the depot. Do not call, come. I will make tea that is mostly sugar.' },
        ],
      },
      { kind: 'objective', text: 'Go to the courier depot office', goal: { type: 'reach', x: depotIn.x, z: depotIn.z, radius: 2.5, inside: 'depot' }, hint: 'Drive to Quinn & Co. and walk in through the front door.' },
      {
        kind: 'checkpoint', id: 'c3-depot',
        spawn: { x: depotIn.x, z: depotIn.z, heading: 0, inside: 'depot', car: { tag: 'courier', kind: 'courier', x: L.depotCar.x, z: L.depotCar.z, heading: L.depotCar.heading! } },
      },
      { kind: 'objective', text: 'Talk to Juno', goal: { type: 'interact', x: junoDesk.x, z: junoDesk.z, radius: 1.8, prompt: 'Talk to Juno', inside: 'depot' }, hint: 'Juno is at the dispatch desk with the two screens.' },
      {
        kind: 'say', mode: 'talk',
        lines: [
          { who: 'Juno', text: 'The tracker kept talking after you dropped the case. Six weeks of Thursdays. Bay 7 in RIICO Phase II, then the Old Dye Works in Phase III, then the Aravalli hills, then back.' },
          { who: 'Juno', text: 'The Dye Works has been shut since the seventies, when RIICO moved the dyers out. Nobody goes there. Except one grey van, every Thursday at noon.' },
        ],
      },
      {
        kind: 'branch', when: (h) => h.flags.c2b === 'work',
        then: [{ kind: 'say', mode: 'talk', lines: briefing('work') }],
        else: [{ kind: 'branch', when: (h) => h.flags.c2b === 'press', then: [{ kind: 'say', mode: 'talk', lines: briefing('press') }], else: [{ kind: 'say', mode: 'talk', lines: briefing('sell') }] }],
      },
      {
        kind: 'say', mode: 'talk',
        lines: [
          { who: 'Juno', text: 'Pick it up, look at it, photograph it. Then get to the Dye Works before the van leaves for the hills.' },
          { who: 'Mara', text: 'And if it is just a delivery slip?' },
          { who: 'Juno', text: 'Then you have delivered a delivery slip. It would be a first for this week.' },
        ],
      },
      { kind: 'objective', text: 'Collect the dispatch order at the Trade Centre', goal: { type: 'interact', x: reception.x, z: reception.z, radius: 1.6, prompt: 'Collect the envelope', inside: 'lobby' }, hint: 'Crane\'s office is in the Trade Centre. Ask at reception.' },
      {
        kind: 'say', mode: 'talk',
        lines: [
          { who: 'Receptionist', text: 'Quinn and Company? Mr. Crane said you were reliable. Sign here. And here.' },
          { who: 'Narrator', text: 'Inside the envelope: a dispatch order for forty truckloads of "ballast stone" from the protected ridge. Two signatures.' },
          { who: 'Mara', text: 'One for the mining department. And one, in blue ink, for the council: S. Rawat.' },
        ],
      },
      { kind: 'do', run: (h) => { h.setCarrying(true); h.toast('📷 Photos of the dispatch order saved', 'good'); h.removeCar('stonevan'); h.ensureCar('stonevan', 'van', L.cannery.carX, L.cannery.carZ, L.cannery.heading); } },
      {
        kind: 'checkpoint', id: 'c3-envelope',
        spawn: { x: reception.x, z: reception.z, heading: Math.PI, inside: 'lobby', carrying: true, car: { tag: 'courier', kind: 'courier', x: L.tower.carX, z: L.tower.carZ, heading: L.tower.heading } },
      },
      {
        kind: 'objective', text: 'Get to the Old Dye Works before the van leaves', timeLimit: 210, failText: 'The van left for the hills before you got there.',
        goal: { type: 'reach', x: L.cannery.x, z: L.cannery.z, radius: 16 }, hint: 'East across the city. Main roads are faster.',
      },
      {
        kind: 'checkpoint', id: 'c3-dyeworks',
        spawn: { x: dyeWorksWait.x, z: dyeWorksWait.z, heading: faceRoad(L.cannery), carrying: true, car: { tag: 'courier', kind: 'courier', x: L.cannery.carX - Math.sin(L.cannery.heading) * 14, z: L.cannery.carZ - Math.cos(L.cannery.heading) * 14, heading: L.cannery.heading } },
      },
      { kind: 'objective', text: 'Photograph the stone being loaded', goal: { type: 'interact', x: dyeWorksYard.x, z: dyeWorksYard.z, radius: 3.6, prompt: 'Take photos' }, hint: 'On foot. The van is parked in the yard.' },
      {
        kind: 'say', mode: 'talk',
        lines: [
          { who: 'Narrator', text: 'Sacks of crushed stone, stamped ARAVALLI MINERALS. Forty truckloads, if the order is honest. It is the only honest thing here.' },
          { who: 'Unknown', text: 'Oi! Courier! What are you photographing?' },
          {
            who: 'Mara', text: 'Somebody has seen me.',
            choices: [
              {
                text: 'Hold up the envelope: "Delivery from Mr. Crane\'s office."', hint: 'Bluff your way out. (Cash out)',
                effect: (h) => { h.flags.c3y = 'bluff'; h.alignment.cashout++; },
                then: [{ who: 'Unknown', text: '...Fine. Leave it on the dashboard and get out of my yard.' }, { who: 'Mara', text: 'I will keep it, thanks. Mr. Crane likes things signed for.' }],
              },
              {
                text: 'Run for the car.', hint: 'They will see your face. (Expose)',
                effect: (h) => { h.flags.c3y = 'seen'; h.alignment.expose++; },
                then: [{ who: 'Narrator', text: 'Somebody shouts a plate number into a phone. Somebody else, in uniform, answers.' }],
              },
              {
                text: 'Keep your head down and walk away slowly.', hint: 'Quiet exit. (Protect)',
                effect: (h) => { h.flags.c3y = 'quiet'; h.alignment.protect++; },
                then: [{ who: 'Narrator', text: 'Nobody remembers a courier in a yellow jacket. Usually.' }],
              },
            ],
          },
        ],
      },
      { kind: 'do', run: (h) => { h.removeCar('stonevan'); h.setWanted(h.flags.c3y === 'seen' ? 3 : h.flags.c3y === 'bluff' ? 1 : 2, true); } },
      { kind: 'objective', text: 'Lose the police', goal: { type: 'loseWanted' }, hint: 'Crane\'s friends in uniform are out. Break line of sight and stay off the main roads.' },
      { kind: 'do', run: (h) => h.setNpc('ines', inesStand.x, inesStand.z, Math.PI, INES, 'thana') },
      {
        kind: 'say', mode: 'radio',
        lines: [
          { who: 'Ines', text: 'I heard the scanner. Whatever you have, bring it to the police station. I have the SHO\'s cabin, and I have sent the SHO to lunch.' },
        ],
      },
      { kind: 'objective', text: 'Meet Ines inside the police station', goal: { type: 'interact', x: inesCabin.x, z: inesCabin.z, radius: 1.8, prompt: 'Talk to Ines', inside: 'thana' }, hint: 'Through the front door, past the duty desk, into the glass cabin.' },
      {
        kind: 'checkpoint', id: 'c3-thana',
        spawn: { x: inesCabin.x - 2.6, z: inesCabin.z + 0.9, heading: Math.PI / 2, inside: 'thana', carrying: true, car: { tag: 'courier', kind: 'courier', x: L.policeHQ.carX, z: L.policeHQ.carZ, heading: L.policeHQ.heading } },
      },
      {
        kind: 'say', mode: 'talk',
        lines: [
          { who: 'Ines', text: 'Show me.' },
          { who: 'Narrator', text: 'Ines reads it twice, then a third time with her finger under the blue ink.' },
          { who: 'Ines', text: 'Rawat signs his own name on a quarry order. Arrogance is the best evidence there is.' },
          { who: 'Ines', text: 'If this goes in an evidence bag now, I can get a warrant in a week. If it goes anywhere else, it is a photograph of a rumour.' },
          {
            who: 'Mara', text: 'It is my name on the receipt for it.',
            choices: [
              {
                text: 'Hand Ines the original.', hint: 'Trust the bureau. (Protect)',
                effect: (h) => { h.flags.c3 = 'ines'; h.alignment.protect++; },
                then: [{ who: 'Ines', text: 'Evidence bag, sealed, signed, dated. You just did more for that ridge than forty councillors.' }],
              },
              {
                text: 'Keep the original for the newspaper. Ines gets a copy.', hint: 'Make it public. (Expose)',
                effect: (h) => { h.flags.c3 = 'press'; h.alignment.expose++; },
                then: [{ who: 'Ines', text: 'A copy. Wonderful. Rawat\'s lawyer will frame it.' }, { who: 'Mara', text: 'Then everyone will see it on his wall.' }],
              },
              {
                text: 'Walk out. Crane will pay more for his own paper.', hint: 'Sell it back. (Cash out)',
                effect: (h) => { h.flags.c3 = 'crane'; h.alignment.cashout++; h.addCash(5000, 'Crane bought back his dispatch order'); },
                then: [{ who: 'Ines', text: 'Then do not come back here, Ms. Quinn. Next time I will be the one asking the questions.' }],
              },
            ],
          },
        ],
      },
      { kind: 'do', run: (h) => { h.setCarrying(false); h.removeNpc('ines'); h.message('Juno', h.flags.c3 === 'crane' ? 'Five thousand. I hope it was worth it. Go home.' : 'You did the thing. Now do the other thing: sleep.'); } },
      { kind: 'objective', text: 'Go home and get some sleep', goal: { type: 'interact', x: bed.x, z: bed.z, radius: 1.8, prompt: 'Go to bed', inside: 'flat' }, hint: 'Greenview Towers, Flat 704. The bed is in the room behind the partition.' },
      {
        kind: 'say',
        lines: [
          { who: 'Mara', text: 'Two signatures. One of them was never going to stay on paper.' },
          { who: 'Mara', text: 'The other one is mine.' },
        ],
      },
      { kind: 'do', run: (h) => h.completeChapter(3) },
    ],
  };

  return { chapter, spots };
}

let built: ReturnType<typeof build> | undefined;
/** Chapter 3. Built on first use: its spots are placed on the city map, which loads while the game starts. */
export const chapter03 = (): Chapter => (built ??= build()).chapter;
/** Story spots, exposed for automated QA. */
export const chapter3Spots = () => (built ??= build()).spots;

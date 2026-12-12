import type { HumanoidLook } from '../../player/Humanoid';
import { LOCATIONS as L, locPoint } from '../../world/CityLayout';
import type { Chapter, Line } from '../types';

const TEO: HumanoidLook = { crowd: 'teo', body: 'man', skin: 0x8d5524, top: 0x4d5656, bottom: 0x1c2833, hair: 0x111111, hat: 0xd35400 };
const INES: HumanoidLook = { crowd: 'ines', body: 'woman', skin: 0xe0ac69, top: 0x2c3e50, bottom: 0x1b2631, hair: 0x5b2c0f };

/** Everything in the chapter that sits on the map, built once the map has loaded. */
function build() {
  const faceRoad = (l: typeof L.depot) => Math.atan2(-l.nx, -l.nz);
  const back = (l: typeof L.depot, m: number) => ({ x: l.carX - Math.sin(l.heading) * m, z: l.carZ - Math.cos(l.heading) * m });

  /** Where Mara waits, lights off, 40 m behind the yard gate. */
  const watchSpot = back(L.pier7, 40);
  const warehouseDock = locPoint(L.warehouse, 0, 6.6);
  const teoSpot = locPoint(L.warehouse, 3, 8.2);
  const dhabaTable = locPoint(L.diner, 2, 5);
  const inesSeat = locPoint(L.diner, 3.4, 6);
  const depotWait = locPoint(L.depot, 2, 1.5);
  const dhabaWait = locPoint(L.diner, -3, 1.5);

  const spots = { watchSpot, warehouseDock, dhabaTable };

  const opener = (c1: unknown): Line[] =>
    c1 === 'deal'
      ? [
          { who: 'Juno', text: 'Five hundred from Silas Crane. I counted it twice. It still smells like trouble.' },
          { who: 'Mara', text: 'It smells like a car payment, Juno.' },
          { who: 'Juno', text: 'Then explain this. It was stitched into the lining of your seat. A tracker.' },
          { who: 'Mara', text: 'Crane bugged my car while I was handing him his box.' },
        ]
      : c1 === 'open'
        ? [
            { who: 'Juno', text: 'I copied every page. Council seals, cargo lists, a stamp from the mining department.' },
            { who: 'Juno', text: 'And this was sewn into the lining of the case. A tracker. Still blinking.' },
            { who: 'Mara', text: 'So whoever owns it watched me drive it across town.' },
          ]
        : [
            { who: 'Juno', text: 'The case is still locked in the back office. Nobody has come for it. That bothers me more than if they had.' },
            { who: 'Juno', text: 'Then I found this sewn into the lining. A tracker. Still blinking.' },
            { who: 'Mara', text: 'So they never needed to chase me. They knew where it was all along.' },
          ];

  const chapter: Chapter = {
    number: 2,
    act: 1,
    title: 'Night Shift',
    synopsis: 'A tracker in the case leads to a truck that leaves Bay 7 every night at ten. Mara follows it.',
    summary: (f) => {
      const teo =
        f.c2 === 'teo' ? 'Teo talked: Crane holds his brother\'s loan, and Councillor Rawat signs the permits.'
          : f.c2 === 'threat' ? 'You threatened Teo, and Crane\'s friends in uniform came running.'
            : 'Teo paid you to forget the crates. You took it, and kept the photos anyway.';
      const ines =
        f.c2b === 'work' ? 'Inspector Ines Varga now has a courier on the inside.'
          : f.c2b === 'press' ? 'The photos are on their way to a newspaper. Ines thinks that is a mistake.'
            : 'You are thinking of selling the photos back to Crane. Ines left the dhaba without finishing her tea.';
      return `${teo} ${ines}`;
    },
    steps: [
      { kind: 'title', title: 'Chapter 2', sub: 'Night Shift', seconds: 3.2 },
      { kind: 'do', run: (h) => { h.setHour(21.3); h.setWeather('cloudy'); h.ensureCar('courier', 'courier', L.depotCar.x, L.depotCar.z, L.depotCar.heading!); } },
      {
        kind: 'checkpoint', id: 'c2-depot',
        spawn: { x: depotWait.x, z: depotWait.z, heading: faceRoad(L.depot), car: { tag: 'courier', kind: 'courier', x: L.depotCar.x, z: L.depotCar.z, heading: L.depotCar.heading! } },
      },
      { kind: 'say', mode: 'talk', lines: [{ who: 'Narrator', text: 'Quinn & Co. depot. The next night, a little after nine.' }] },
      {
        kind: 'branch', when: (h) => h.flags.c1 === 'deal',
        then: [{ kind: 'say', mode: 'talk', lines: opener('deal') }],
        else: [{ kind: 'branch', when: (h) => h.flags.c1 === 'open', then: [{ kind: 'say', mode: 'talk', lines: opener('open') }], else: [{ kind: 'say', mode: 'talk', lines: opener('depot') }] }],
      },
      {
        kind: 'say', mode: 'talk',
        lines: [
          { who: 'Juno', text: 'I read its history. Every night at ten, it sits at Bay 7. Then it drives somewhere. Then it comes back.' },
          { who: 'Mara', text: 'A truck. Halvorsen\'s truck.' },
          { who: 'Juno', text: 'Park down the road from the yard, lights off. When it leaves, follow it. Not too close, not too far.' },
          { who: 'Mara', text: 'I have tailed nothing in my life except the monsoon traffic on the Alwar bypass.' },
          { who: 'Juno', text: 'Same idea. Fewer goats.' },
        ],
      },
      { kind: 'objective', text: 'Get in the hatchback', goal: { type: 'enterVehicle', tag: 'courier' }, hint: 'Walk to the car and press E.' },
      { kind: 'objective', text: 'Wait down the road from Bay 7', goal: { type: 'reach', x: watchSpot.x, z: watchSpot.z, radius: 12, mode: 'vehicle' }, hint: 'Park behind the yard gate and keep your distance.' },
      {
        kind: 'checkpoint', id: 'c2-watch',
        spawn: { x: watchSpot.x, z: watchSpot.z, heading: L.pier7.heading, inCar: true, car: { tag: 'courier', kind: 'courier', x: watchSpot.x, z: watchSpot.z, heading: L.pier7.heading } },
      },
      // A fresh truck every attempt, so a retry never inherits a half-finished route.
      { kind: 'do', run: (h) => { h.removeCar('truck'); h.ensureCar('truck', 'van', L.pier7.carX, L.pier7.carZ, L.pier7.heading); } },
      {
        kind: 'say', mode: 'radio',
        lines: [
          { who: 'Mara', text: 'Ten o\'clock. Gate is opening.' },
          { who: 'Mara', text: 'Grey van, no logo, plates taped over. That is not suspicious at all.' },
          { who: 'Juno', text: 'Stay back. If the driver sees the same headlights for five turns, he will know.' },
        ],
      },
      { kind: 'do', run: (h) => h.driveCar('truck', L.warehouse.carX, L.warehouse.carZ, 10.5) },
      {
        kind: 'objective', text: 'Tail the van', goal: { type: 'tail', tag: 'truck', near: 12, far: 150 },
        hint: 'Keep the van in sight: closer than 150 m, but never right on its bumper.',
      },
      {
        kind: 'say', mode: 'radio',
        lines: [
          { who: 'Mara', text: 'It turned into Saltmarket Logistics. Teo\'s place.' },
          { who: 'Juno', text: 'The man who told you to see nothing. Go and see something. Photos, Mara. Plates, crates, faces.' },
        ],
      },
      { kind: 'objective', text: 'Photograph the crates at the loading dock', goal: { type: 'interact', x: warehouseDock.x, z: warehouseDock.z, radius: 3.4, prompt: 'Take photos' }, hint: 'Leave the car out of sight and go on foot.' },
      { kind: 'do', run: (h) => { h.toast('📷 Photos saved: crates stamped ARAVALLI MINERALS, permit no. 7781', 'good'); h.setNpc('teo', teoSpot.x, teoSpot.z, faceRoad(L.warehouse) + Math.PI, TEO); } },
      {
        kind: 'checkpoint', id: 'c2-dock',
        spawn: { x: warehouseDock.x, z: warehouseDock.z, heading: faceRoad(L.warehouse), car: { tag: 'courier', kind: 'courier', x: L.warehouse.carX, z: L.warehouse.carZ, heading: L.warehouse.heading } },
      },
      {
        kind: 'say', mode: 'talk',
        lines: [
          { who: 'Teo', text: 'You. I told you: see nothing.' },
          { who: 'Mara', text: 'Mining permits in a logistics warehouse, Teo. In crates that say minerals and weigh like paper.' },
          { who: 'Teo', text: 'Those are not permits. They are the quarry. Every hill they are not allowed to cut, on paper, signed and stamped.' },
          { who: 'Teo', text: 'Crane holds my brother\'s loan. If I talk, my brother pays. You understand?' },
          {
            who: 'Mara', text: 'I understand. Now you understand me.',
            choices: [
              {
                text: '"Help me end this, and your brother is free of him."', hint: 'Win Teo over. (Protect)',
                effect: (h) => { h.flags.c2 = 'teo'; h.alignment.protect++; },
                then: [
                  { who: 'Teo', text: '...Councillor Rawat signs the permits. Crane moves the stone. The van goes to the hills every Thursday.' },
                  { who: 'Teo', text: 'And Crane has friends in uniform. Someone saw your car. Go, before they come.' },
                ],
              },
              {
                text: '"Talk, or I walk these photos into the police station."', hint: 'Lean on him. (Expose)',
                effect: (h) => { h.flags.c2 = 'threat'; h.alignment.expose++; },
                then: [
                  { who: 'Teo', text: 'The police station? Which police do you think Crane pays?' },
                  { who: 'Narrator', text: 'Teo already has his phone to his ear.' },
                ],
              },
              {
                text: '"Make it worth my while to forget tonight."', hint: 'Take a cut. (Cash out)',
                effect: (h) => { h.flags.c2 = 'cut'; h.alignment.cashout++; h.addCash(200, 'Teo\'s hush money'); },
                then: [
                  { who: 'Teo', text: 'Two hundred. It is all I have on me. Now go, the patrol comes by at half past.' },
                  { who: 'Mara', text: 'Pleasure doing business.' },
                ],
              },
            ],
          },
        ],
      },
      { kind: 'do', run: (h) => { h.removeNpc('teo'); h.removeCar('truck'); h.setWanted(h.flags.c2 === 'threat' ? 3 : h.flags.c2 === 'cut' ? 1 : 2, true); } },
      {
        kind: 'say', mode: 'radio',
        lines: [
          { who: 'Juno', text: 'Mara, your plate is on the scanner. Again. Who did you upset this time?' },
          { who: 'Mara', text: 'Everybody, Juno. Just about everybody.' },
          { who: 'Unknown', text: 'Ms. Quinn. It is the clerk from Bay 7. When you are clear, come to the dhaba on the highway. Come alone.' },
        ],
      },
      { kind: 'objective', text: 'Lose the police', goal: { type: 'loseWanted' }, hint: 'Break line of sight: side streets, under trees, round the back of the factories.' },
      { kind: 'do', run: (h) => h.setNpc('ines', inesSeat.x, inesSeat.z, faceRoad(L.diner) + Math.PI, INES) },
      {
        kind: 'checkpoint', id: 'c2-dhaba',
        spawn: { x: dhabaWait.x, z: dhabaWait.z, heading: faceRoad(L.diner), car: { tag: 'courier', kind: 'courier', x: L.diner.carX, z: L.diner.carZ, heading: L.diner.heading } },
      },
      { kind: 'objective', text: 'Meet the clerk at the Highway Dhaba on NH-919', goal: { type: 'reach', x: L.diner.x, z: L.diner.z, radius: 14 }, hint: 'Follow the yellow marker west to the highway.' },
      { kind: 'objective', text: 'Sit down with her', goal: { type: 'interact', x: dhabaTable.x, z: dhabaTable.z, radius: 3.4, prompt: 'Sit down' } },
      {
        kind: 'say', mode: 'talk',
        lines: [
          { who: 'Ines', text: 'Two cutting chai. You look like you need the sugar.' },
          { who: 'Mara', text: 'Gate clerks do not usually call couriers at midnight.' },
          { who: 'Ines', text: 'Gate clerks do not usually carry a badge. Inspector Ines Varga, anti-corruption bureau. Eight months at that desk.' },
          { who: 'Ines', text: 'Eight months, and you got further in two nights by being too stubborn to drop a box.' },
          { who: 'Mara', text: 'So arrest Crane. I have photos of the crates. Permit seven-seven-eight-one.' },
          { who: 'Ines', text: 'Photos of paper do not convict a councillor. I need Crane moving that stone, and Rawat\'s name on the order.' },
          {
            who: 'Ines', text: 'Crane will want you back on his routes now. He likes people who are good at not being caught. Work with me.',
            choices: [
              {
                text: '"Fine. I drive for Crane, and I report to you."', hint: 'Go inside for the bureau. (Protect)',
                effect: (h) => { h.flags.c2b = 'work'; h.alignment.protect++; },
                then: [{ who: 'Ines', text: 'Good. Keep your phone charged and your mouth shut. And Mara: thank you.' }],
              },
              {
                text: '"I am sending the photos to the newspaper tonight."', hint: 'Go public. (Expose)',
                effect: (h) => { h.flags.c2b = 'press'; h.alignment.expose++; },
                then: [{ who: 'Ines', text: 'Then Crane burns the warehouse by morning, and Rawat gives a speech about fake news. Think about it.' }],
              },
              {
                text: '"Crane would pay a lot more for these than you would."', hint: 'Sell the photos back. (Cash out)',
                effect: (h) => { h.flags.c2b = 'sell'; h.alignment.cashout++; },
                then: [{ who: 'Ines', text: 'He would. Right up until he decided you were cheaper buried. Your tea is getting cold.' }],
              },
            ],
          },
        ],
      },
      { kind: 'do', run: (h) => { h.removeNpc('ines'); h.message('Juno', 'Get some sleep. Whatever you decided, we decide it together tomorrow.'); } },
      { kind: 'objective', text: 'Head home to Greenview Towers', goal: { type: 'reach', x: L.apartment.x, z: L.apartment.z, radius: 7 }, hint: 'Follow the yellow marker. The tower block is south of the main road.' },
      {
        kind: 'say',
        lines: [
          { who: 'Mara', text: 'A councillor, a quarry and a man who bugs cars for fun.' },
          { who: 'Mara', text: 'And me, in the middle, with a hatchback I still owe money on.' },
        ],
      },
      { kind: 'do', run: (h) => h.completeChapter(2) },
    ],
  };

  return { chapter, spots };
}

let built: ReturnType<typeof build> | undefined;
/** Chapter 2. Built on first use: its spots are placed on the city map, which loads while the game starts. */
export const chapter02 = (): Chapter => (built ??= build()).chapter;
/** Story spots, exposed for automated QA. */
export const chapter2Spots = () => (built ??= build()).spots;

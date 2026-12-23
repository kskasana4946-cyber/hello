// Pictures drawn in code: medicine strips and the "where it happens" anatomy picture.
import { esc } from './i18n.js';

// ---------- icons (lucide outlines, 18px, one stroke) ----------
const ICONS = {
  alert: '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3Z"/><path d="M12 9v4M12 17h.01"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
};
export const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

// ---------- medicine strips ----------
// Tablet shape and colour are illustrative, not a pill identifier.
const LOOK = {
  tadalafil: ['Tadalafil', 'टैडालाफिल', 'oval', '#e9ae3c'],
  'isosorbide mononitrate': ['Isosorbide mononitrate', 'आइसोसॉर्बाइड मोनोनाइट्रेट', 'round', '#f4f1ea'],
  ciprofloxacin: ['Ciprofloxacin', 'सिप्रोफ्लोक्सासिन', 'oval', '#f6f5f1'],
  warfarin: ['Warfarin', 'वारफारिन', 'round', '#eea58c'],
  diclofenac: ['Diclofenac', 'डाइक्लोफेनाक', 'round', '#b9622f'],
  'potassium citrate': ['Potassium citrate', 'पोटैशियम साइट्रेट', 'oval', '#d9c39a'],
  spironolactone: ['Spironolactone', 'स्पाइरोनोलैक्टोन', 'round', '#ead58f'],
};

function tablets(shape, colour) {
  const oval = shape === 'oval';
  const [cols, rx, ry] = oval ? [4, 40, 24] : [5, 29, 29];
  const step = 400 / cols;
  let out = '';
  for (let r = 0; r < 2; r++) for (let c = 0; c < cols; c++) {
    const x = step * (c + 0.5), y = 42 + r * 76;
    const el = (dx, attrs) => `<rect x="${x - rx - dx}" y="${y - ry - dx}" width="${2 * (rx + dx)}" height="${2 * (ry + dx)}" rx="${ry + dx}" ${attrs}/>`;
    out += el(6, 'fill="#fff" fill-opacity=".5" stroke="#6d737a" stroke-opacity=".4"')
      + el(0, `fill="${colour}"`) + el(0, 'fill="url(#pill)"')
      + `<path d="M${x - rx * 0.62} ${y - ry * 0.86}q${rx * 0.5} ${-ry * 0.22} ${rx} 0" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".85"/>`;
  }
  return `<svg class="tabs" viewBox="0 0 400 160" aria-hidden="true"><defs><radialGradient id="pill" cx=".38" cy=".28" r=".85"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#2b1a00" stop-opacity=".34"/></radialGradient></defs>${out}</svg>`;
}

export const drugName = (d) => LOOK[d]?.[0] || d;

export function strip(drug) {
  const [en, hi, shape, colour] = LOOK[drug];
  return `<div class="strip"><div class="strip-name"><span lang="en">${esc(en)}</span><span lang="hi">${esc(hi)}</span></div>${tablets(shape, colour)}</div>`;
}

// ---------- anatomy picture ----------
// Front view: the person faces the reader, so their left side is on the reader's right.
const LABEL = {
  kidney: ['Kidney', 'किडनी'], bladder: ['Bladder', 'मूत्राशय'], prostate: ['Prostate', 'प्रोस्टेट'],
  big: ['Enlarged prostate', 'बढ़ा हुआ प्रोस्टेट'], stone: ['Stone', 'पथरी'], camera: ['Camera goes in here', 'कैमरा यहाँ से जाता है'],
};

export function anatomy(procedure, { sex = 'M', side = 'left', lang = 'both' } = {}) {
  const male = sex === 'M', turp = procedure === 'TURP', urs = procedure === 'Ureteroscopy';
  const end = male ? 440 : 418;
  const flip = urs && side === 'right';
  const say = (k, x, y, cls = '') => {
    const [en, hi] = LABEL[k], rows = lang === 'both' ? [[en, 'en'], [hi, 'hi']] : [lang === 'hi' ? [hi, 'hi'] : [en, 'en']];
    return `<text x="${x}" y="${y - (rows.length - 1) * 11 + 6}" class="${cls}">${rows.map(([t, l], i) => `<tspan x="${x}" dy="${i ? 23 : 0}" lang="${l}">${t}</tspan>`).join('')}</text>`;
  };
  const lead = (x1, y1, x2, cls = '') => `<path class="lead ${cls}" d="M${x1} ${y1}H${x2}"/>`;
  const kidney = '<path class="organ" d="M262 52c36 0 50 30 50 56 0 28-16 54-46 54-20 0-28-14-24-28 3-10 3-18-2-28-10-20-4-54 22-54Z"/>';
  const ureter = 'M240 124C216 142 226 196 224 232 222 258 214 272 206 288';
  const tube = `<path class="tube-o" d="${ureter}"/><path class="tube-i" d="${ureter}"/>`;
  const mirror = (s) => `<g transform="translate(360 0) scale(-1 1)">${s}</g>`;
  const scope = turp ? 'M180 440V368'
    : urs ? 'M180 440V340C180 306 196 304 206 288 214 272 222 258 223 222'
      : `M180 ${end}V318`;
  const draw = (s) => (flip ? mirror(s) : s);
  const what = { TURP: 'the prostate, just below the bladder, blocking the way out', Ureteroscopy: `a stone in the tube between the ${side} kidney and the bladder`, Cystoscopy: 'the inside of the bladder' }[procedure];
  return `<svg class="anatomy" viewBox="0 24 560 436" role="img" aria-label="Front view of the kidneys and bladder. The picture shows ${what}. A blue line shows the path of the camera.">
   <path class="body" d="M26 24C22 100 46 150 44 214 42 280 8 320 6 396L10 460H350L354 396C352 320 318 280 316 214 314 150 372 100 334 24Z"/>
   ${tube}${mirror(tube)}${kidney}${mirror(kidney)}
   <path class="organ" d="M180 264c44 0 60 24 56 52-4 30-30 40-46 50h-20c-16-10-42-20-46-50-4-28 12-52 56-52Z"/>
   <path class="tube-o" d="M180 362V${end}"/><path class="tube-i" d="M180 362V${end}"/>
   ${male ? `<path class="organ ${turp ? 'wrong' : ''}" d="${turp ? 'M180 360c36-6 54 8 54 28 0 21-25 30-40 28-6-1-8-5-14-5s-8 4-14 5c-15 2-40-7-40-28 0-20 18-34 54-28Z' : 'M180 364c22-3 32 5 32 17s-15 18-24 17c-4-1-5-3-8-3s-4 2-8 3c-9 1-24-5-24-17s10-20 32-17Z'}"/>` : ''}
   ${draw(`<path class="scope-edge" d="${scope}"/><path class="scope" d="${scope}"/>`)}
   ${urs ? draw('<path class="stone" d="m216 190 12-6 10 8 1 14-9 9-14-2-7-11Z"/>') : ''}
   ${lead(306, 96, 372)}${say('kidney', 380, 96)}
   ${urs ? lead(flip ? 144 : 240, 200, 372, 'wrong') + say('stone', 380, 200, 'wrong') : ''}
   ${lead(238, 306, 372)}${say('bladder', 380, 306)}
   ${male ? lead(turp ? 234 : 212, turp ? 386 : 380, 372, turp ? 'wrong' : '') + say(turp ? 'big' : 'prostate', 380, turp ? 380 : 374, turp ? 'wrong' : '') : ''}
   ${lead(188, end - 6, 372, 'blue')}${say('camera', 380, end - 6, 'blue')}
  </svg>`;
}

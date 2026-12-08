import { PLAYER_START } from '../world/CityLayout';
/**
 * Versioned localStorage saves with validation and a migration hook. One autosave slot plus the
 * settings blob. Saving never throws into gameplay (private mode / quota errors are reported).
 */
export const SAVE_VERSION = 2;
const SAVE_KEY = 'harborvale.save';
const SETTINGS_KEY = 'harborvale.settings';

export interface SaveData {
  version: number;
  savedAt: string;
  chapter: number;
  /** Checkpoint path inside the active chapter, or null when the chapter is not in progress. */
  checkpoint: number[] | null;
  completed: number[];
  flags: Record<string, string | number | boolean>;
  alignment: { protect: number; cashout: number; expose: number };
  cash: number;
  hour: number;
  player: { x: number; y: number; z: number; heading: number };
  stats: { deliveries: number; distanceKm: number; busted: number; playSeconds: number };
  messages: { from: string; text: string }[];
}

export function newSave(): SaveData {
  return {
    version: SAVE_VERSION,
    savedAt: new Date().toISOString(),
    chapter: 1,
    checkpoint: null,
    completed: [],
    flags: {},
    alignment: { protect: 0, cashout: 0, expose: 0 },
    cash: 120,
    hour: 9.5,
    player: { x: PLAYER_START.x, y: 0.1, z: PLAYER_START.z, heading: PLAYER_START.heading },
    stats: { deliveries: 0, distanceKm: 0, busted: 0, playSeconds: 0 },
    messages: [{ from: 'Juno (Dispatch)', text: 'Morning! Big day. Swing by the depot when you are up.' }],
  };
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function migrate(raw: Record<string, unknown>): SaveData | null {
  // Future versions transform older shapes here, e.g. if (raw.version === 1) { ...; raw.version = 2 }.
  if (raw.version !== SAVE_VERSION) return null;
  const base = newSave();
  const d = { ...base, ...raw } as SaveData;
  if (!isNum(d.chapter) || !isNum(d.cash) || !d.player || !isNum(d.player.x) || !isNum(d.player.z)) return null;
  d.alignment = { ...base.alignment, ...(d.alignment ?? {}) };
  d.stats = { ...base.stats, ...(d.stats ?? {}) };
  d.flags = d.flags ?? {};
  d.completed = Array.isArray(d.completed) ? d.completed.filter(isNum) : [];
  d.checkpoint = Array.isArray(d.checkpoint) && d.checkpoint.every(isNum) ? d.checkpoint : null;
  d.messages = Array.isArray(d.messages) ? d.messages.slice(-40) : [];
  return d;
}

export const SaveSystem = {
  load(): SaveData | null {
    try {
      const txt = localStorage.getItem(SAVE_KEY);
      if (!txt) return null;
      return migrate(JSON.parse(txt));
    } catch {
      return null;
    }
  },
  write(data: SaveData): boolean {
    try {
      data.savedAt = new Date().toISOString();
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
      return true;
    } catch {
      return false;
    }
  },
  clear() {
    try {
      localStorage.removeItem(SAVE_KEY);
    } catch {
      /* ignore */
    }
  },
  loadSettings<T extends object>(defaults: T): T {
    try {
      const txt = localStorage.getItem(SETTINGS_KEY);
      return txt ? { ...defaults, ...JSON.parse(txt) } : defaults;
    } catch {
      return defaults;
    }
  },
  writeSettings(s: object) {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
    } catch {
      /* ignore */
    }
  },
};

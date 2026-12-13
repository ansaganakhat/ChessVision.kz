import type { DatasetSample } from './dataset';
import { Chess, type Color } from 'chess.js';
import { makeClock, pauseClock, type Clock } from './clock';
import { squareRegions, validCorners, type Orientation, type Point } from './geometry';
import type { VisionModel } from './vision';

export type GameMode = 'browser' | 'manual' | 'demo' | 'legacy';
export type MoveRecord = { stamp: string | null; clock: Record<Color, number> | null; confirmedAt?: string; evidenceAt?: string; active?: Color };
export type Session = {
  id: string; pgn: string; records: MoveRecord[]; clock: Clock; mode: GameMode;
  created: string; updated: string; finished: boolean;
};
export type SavedCalibration = { key: string; corners: Point[]; rotation: Orientation; model: VisionModel; squares?: Point[][] };
const activeKey = 'cv.active-session.v1';

export function calibrationKey(deviceId: string, width: number, height: number) {
  return [deviceId, width, height].join('|');
}

export function parsePgn(pgn: string) {
  const game = new Chess();
  if (pgn.trim()) game.loadPgn(pgn);
  return game;
}

export function resultOf(game: Chess) {
  if (game.isCheckmate()) return game.turn() === 'b' ? '1-0' : '0-1';
  return game.isDraw() ? '1/2-1/2' : '*';
}

export function newSession(mode: GameMode, game = new Chess(), finished = false): Session {
  const now = new Date().toISOString();
  const moves = game.history();
  const header = game.getHeaders().Result || '*';
  const result = header === '*' ? resultOf(game) : header;
  game.setHeader('Result', result);
  return { id: crypto.randomUUID(), pgn: game.pgn(), records: moves.map(() => ({ stamp: null, clock: null })),
    clock: makeClock(5, 0, game.turn(), mode === 'browser'), mode, created: now, updated: now, finished: finished || result !== '*' };
}

function validTimes(value: unknown): value is Record<Color, number> {
  if (!value || typeof value !== 'object') return false;
  const { w, b } = value as Record<Color, number>;
  return Number.isFinite(w) && Number.isFinite(b) && w >= 0 && b >= 0;
}

export function validateSession(input: unknown): Session {
  if (!input || typeof input !== 'object') throw Error('Invalid game');
  const session = input as Session;
  if (typeof session.id !== 'string' || typeof session.pgn !== 'string' || typeof session.finished !== 'boolean' ||
    !Array.isArray(session.records) || !['browser', 'manual', 'demo', 'legacy'].includes(session.mode) ||
    !Number.isFinite(Date.parse(session.updated)) || !Number.isFinite(Date.parse(session.created))) throw Error('Invalid game metadata');
  const game = parsePgn(session.pgn);
  if (game.history().length !== session.records.length ||
    session.records.some(r => !r || (r.stamp !== null && !Number.isFinite(Date.parse(r.stamp))) ||
      (r.clock !== null && !validTimes(r.clock)) ||
      (r.evidenceAt !== undefined && !Number.isFinite(Date.parse(r.evidenceAt))) ||
      (r.confirmedAt !== undefined && !Number.isFinite(Date.parse(r.confirmedAt))) ||
      (r.active !== undefined && r.active !== 'w' && r.active !== 'b'))) throw Error('PGN and move metadata differ');
  const clock = session.clock;
  if (!clock || !validTimes(clock.ms) || !Number.isFinite(clock.base) || clock.base <= 0 ||
    !Number.isFinite(clock.increment) || clock.increment < 0 || !['w', 'b'].includes(clock.active) ||
    (clock.flagged !== null && !['w', 'b'].includes(clock.flagged)) ||
    typeof clock.automatic !== 'boolean' || typeof clock.started !== 'boolean') throw Error('Invalid clock');
  return { ...session, pgn: game.pgn(), clock: { ...clock, since: null } };
}

export function deserializeBackup(json: string) {
  const backup = JSON.parse(json);
  if (backup.version !== 1 || !Array.isArray(backup.games)) throw Error('Invalid backup version');
  return (backup.games as unknown[]).map(validateSession);
}

export function restoreActive() {
  try {
    const raw = localStorage.getItem(activeKey);
    if (raw) return validateSession(JSON.parse(raw));
  } catch { /* History in IndexedDB remains available */ }
  return newSession('browser');
}

export function saveActive(session: Session, now = performance.now()) {
  const saved = { ...session, clock: pauseClock(session.clock, now) };
  try { localStorage.setItem(activeKey, JSON.stringify(saved)); return true; } catch { return false; }
}

let connection: Promise<IDBDatabase> | undefined;
function database() {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('chessvision', 2);
    request.onupgradeneeded = event => {
      if (event.oldVersion < 1) {
        request.result.createObjectStore('games', { keyPath: 'id' });
        request.result.createObjectStore('calibrations', { keyPath: 'key' });
      }
      request.result.createObjectStore('dataset', { keyPath: 'id' });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); connection = undefined; };
      resolve(db);
    };
    request.onerror = () => { connection = undefined; reject(request.error); };
    request.onblocked = () => { connection = undefined; reject(Error('Database upgrade blocked')); };
  });
  return connection;
}

async function transact<T>(store: string, mode: IDBTransactionMode, run: (data: IDBObjectStore) => IDBRequest<T>) {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const request = run(transaction.objectStore(store));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error ?? request.error);
    transaction.onerror = () => reject(transaction.error ?? request.error);
  });
}

export const saveGame = (session: Session) => transact('games', 'readwrite',
  store => store.put({ ...session, clock: pauseClock(session.clock, performance.now()) }));
export const deleteGame = (id: string) => transact('games', 'readwrite', store => store.delete(id));
export async function listGames() {
  const games = await transact<Session[]>('games', 'readonly', store => store.getAll());
  return games.sort((a, b) => b.updated.localeCompare(a.updated));
}

export async function restoreGames(games: Session[]) {
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('games', 'readwrite');
    const store = transaction.objectStore('games');
    for (const incoming of games) {
      const request = store.get(incoming.id);
      request.onsuccess = () => {
        if (!request.result || request.result.updated < incoming.updated) store.put(incoming);
      };
    }
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

export const saveCalibration = (calibration: SavedCalibration) =>
  transact('calibrations', 'readwrite', store => store.put({ ...calibration, squares: squareRegions(calibration.corners, calibration.rotation) }));
export async function loadCalibration(key: string) {
  const item = await transact<SavedCalibration | undefined>('calibrations', 'readonly', store => store.get(key));
  return item && validCorners(item.corners) && item.model?.reference?.samples instanceof Float32Array ? { ...item, squares: squareRegions(item.corners, item.rotation) } : undefined;
}
export const deleteCalibration = (key: string) => transact('calibrations', 'readwrite', store => store.delete(key));

export function download(name: string, value: string, type: string) {
  const url = URL.createObjectURL(new Blob([value], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type SerializedCalibration = Omit<SavedCalibration, 'model'> & {
  model: Omit<VisionModel, 'reference'> & { reference: { samples: number[]; edges: number[] } };
};
type PortableBackup = { version: 2; games: Session[]; calibrations: SerializedCalibration[]; camera: string | null };

export async function exportBackup(): Promise<PortableBackup> {
  const [games, calibrations] = await Promise.all([listGames(),
    transact<SavedCalibration[]>('calibrations', 'readonly', store => store.getAll())]);
  let camera: string | null = null;
  try { camera = localStorage.getItem('cv.camera'); } catch { /* game export is still available */ }
  return { version: 2, games, camera, calibrations: calibrations.map(({ model, ...geometry }) => ({
    ...geometry, model: { ...model, reference: { samples: [...model.reference.samples], edges: [...model.reference.edges] } },
  })) };
}

function portableCalibration(input: SerializedCalibration): SavedCalibration {
  const channels = (items: unknown, length: number): items is number[] =>
    Array.isArray(items) && items.length === length && items.every(v => typeof v === 'number' && Number.isFinite(v));
  if (!input || typeof input.key !== 'string' || !Array.isArray(input.corners) || !validCorners(input.corners) ||
    ![0, 90, 180, 270].includes(input.rotation)) throw Error('Invalid calibration geometry');
  const { reference, threshold, white, black } = input.model ?? {};
  if (!reference || !channels(reference.samples, 19200) || !channels(reference.edges, 224) ||
    !Number.isFinite(threshold) || threshold < 1 || threshold > 100 ||
    ![white, black].every(cluster => cluster && channels(cluster.mean, 3) &&
      channels(cluster.scale, 3) && cluster.scale.every(v => v > 0))) throw Error('Invalid calibration model');
  return { ...input, squares: squareRegions(input.corners, input.rotation), model: { threshold, white, black, reference: {
    samples: new Float32Array(reference.samples), edges: new Float32Array(reference.edges),
  } } };
}

export async function importBackup(value: string) {
  const input = JSON.parse(value);
  if (input?.version === 1) return restoreGames(deserializeBackup(value));
  if (input?.version !== 2 || !Array.isArray(input.games) || !Array.isArray(input.calibrations)) throw Error('Invalid backup');
  const games: Session[] = input.games.map(validateSession);
  const calibrations: SavedCalibration[] = input.calibrations.map(portableCalibration);
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(['games', 'calibrations'], 'readwrite');
    const gameStore = transaction.objectStore('games');
    for (const incoming of games) {
      const read = gameStore.get(incoming.id);
      read.onsuccess = () => { if (!read.result || read.result.updated < incoming.updated) gameStore.put(incoming); };
    }
    const calibrationStore = transaction.objectStore('calibrations');
    for (const saved of calibrations) {
      const read = calibrationStore.get(saved.key);
      read.onsuccess = () => { if (!read.result) calibrationStore.put(saved); };
    }
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
  try {
    if (typeof input.camera !== 'string' || localStorage.getItem('cv.camera')) return;
    const preference = JSON.parse(input.camera);
    if (preference && typeof preference.deviceId === 'string' && Number.isInteger(preference.size) &&
      preference.size >= 0 && preference.size <= 5 && [30, 60].includes(preference.fps)) {
      localStorage.setItem('cv.camera', input.camera);
    }
  } catch { /* optional browser preferences may be unavailable */ }
}

export const listSamples = () => transact<DatasetSample[]>('dataset', 'readonly', store => store.getAll());
export const saveSample = (sample: DatasetSample) => transact('dataset', 'readwrite', store => store.put(sample));
export const deleteSample = (id: string) => transact('dataset', 'readwrite', store => store.delete(id));

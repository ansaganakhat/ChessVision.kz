import 'fake-indexeddb/auto';
import { Chess } from 'chess.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { autoAnnotate, classNames, yoloLabels } from './dataset';
import { detectBoard } from './auto-board';
import { cameraIssue, openCamera, stopStream } from './camera';
import { confirmPhysicalTurn, correctClock, makeClock, pauseClock, pressClock, resumeClock, snapshot } from './clock';
import { homography, oriented, project, squareAt, UNIT, validCorners, warp, warpMap } from './geometry';
import { legalMatches, MoveTracker, positionPattern } from './move-tracker';
import { deserializeBackup, listGames, newSession, parsePgn, restoreActive, restoreGames, saveActive, saveGame } from './storage';
import { parseEvaluation } from './stockfish';
import { average, calibrate, classify, describe as describePixels, looksEmpty, RoiClassifier, scanMovement, type Observation, type SquareState } from './vision';

const start = new Chess();
const pattern = positionPattern(start.fen());
const blank = () => Array<SquareState>(64).fill('-');

function rendered(states: SquareState[], brightness = 0, hand = false, offset = 0) {
  const out = new Uint8ClampedArray(640 * 640 * 4);
  for (let y = 0; y < 640; y++) for (let x = 0; x < 640; x++) {
    const bx = (x + offset + 640) % 640;
    const col = Math.floor(bx / 80), row = Math.floor(y / 80);
    const tile = (col + row) % 2 ? 112 : 203;
    const piece = states[row * 8 + col];
    const onPiece = Math.hypot(bx % 80 - 40, y % 80 - 40) < 23;
    const value = onPiece && piece === 'w' ? 237 : onPiece && piece === 'b' ? 28 : tile;
    const i = (y * 640 + x) * 4;
    out[i] = hand && x > 240 && y > 180 ? 182 : value + brightness;
    out[i + 1] = hand && x > 240 && y > 180 ? 110 : value + brightness - 6;
    out[i + 2] = hand && x > 240 && y > 180 ? 83 : value + brightness - 14;
    out[i + 3] = 255;
  }
  return out;
}

function reading(fen: string, stamp: number, overrides: Partial<Observation> = {}): Observation {
  const squares = positionPattern(fen).map(state => ({ state, confidence: 0.9, occupancy: state === '-' ? 0 : 0.4, difference: 40, motion: 0 }));
  return { squares, stamp, motion: 0, occluded: false, shifted: false, ...overrides };
}
function settle(tracker: MoveTracker, game: Chess, after: string, offset = 0) {
  const updates = [0, 55, 110, 165, 220, 275, 330, 390].map(stamp => tracker.submit(game, reading(after, stamp + offset)));
  return updates.find(update => update.state === 'CONFIRMED') ?? updates.at(-1)!;
}
function play(fen: string, ...moves: string[]) {
  const game = new Chess(fen);
  moves.forEach(san => game.move(san));
  return game;
}

describe('perspective geometry and calibration', () => {
  const corners = [{ x: 0.12, y: 0.16 }, { x: 0.83, y: 0.1 }, { x: 0.92, y: 0.81 }, { x: 0.2, y: 0.91 }];
  it('maps all 64 square centers through the homography', () => {
    const transform = homography(UNIT, corners);
    const inverse = homography(corners, UNIT);
    expect(validCorners(corners)).toBe(true);
    const names = new Set<string>();
    for (let i = 0; i < 64; i++) {
      const x = (i % 8 + 0.5) / 8, y = (Math.floor(i / 8) + 0.5) / 8;
      const projected = project(transform, x, y);
      const back = project(inverse, projected.x, projected.y);
      expect(back.x).toBeCloseTo(x, 8);
      expect(back.y).toBeCloseTo(y, 8);
      names.add(squareAt(i));
    }
    expect(names.size).toBe(64);
    expect([squareAt(0), squareAt(7), squareAt(56), squareAt(63)]).toEqual(['a8', 'h8', 'a1', 'h1']);
  });
  it('rotates each quarter turn and rejects crossed, tiny and nonfinite points', () => {
    for (const angle of [0, 90, 180, 270] as const) {
      const order = oriented(corners, angle);
      expect(order[0]).toBe(corners[angle / 90]);
      expect(validCorners(order)).toBe(true);
      expect(warp(new Uint8ClampedArray(640 * 640 * 4), warpMap(homography(UNIT, order), 640, 640)).length).toBe(640 * 640 * 4);
    }
    expect(validCorners([corners[0], corners[2], corners[1], corners[3]])).toBe(false);
    expect(validCorners(UNIT.map(({ x, y }) => ({ x: x / 10, y: y / 10 })))).toBe(false);
    expect(validCorners([{ x: NaN, y: 0 }, ...corners.slice(1)])).toBe(false);
  });
  it('locates a real alternating lattice in a raster and rejects a uniform image', () => {
    const raster = new Uint8ClampedArray(800 * 720 * 4).fill(50);
    const data = rendered(pattern);
    for (let y = 0; y < 640; y++) raster.set(data.subarray(y * 2560, (y + 1) * 2560), ((40 + y) * 800 + 80) * 4);
    const detected = detectBoard({ width: 800, height: 720, data: raster });
    expect(detected).not.toBeNull();
    expect(detected![0].x).toBeCloseTo(0.1, 1);
    expect(detected![2].y).toBeCloseTo(680 / 720, 1);
    expect(detectBoard({ width: 800, height: 720, data: raster.fill(50) })).toBe(null);
  });
});

describe('vision and legal chess state', () => {
  const reference = average(Array.from({ length: 3 }, () => describePixels(rendered(blank()))));
  const model = calibrate(reference, describePixels(rendered(pattern)), pattern)!;
  it('calibrates occupancy and colors, compensates global light and rejects wrong starting positions', () => {
    expect(model).toBeTruthy();
    expect(looksEmpty(reference)).toBe(true);
    expect(looksEmpty(describePixels(rendered(pattern)))).toBe(false);
    expect(calibrate(reference, describePixels(rendered(blank())), pattern)).toBeNull();
    const visible = classify(describePixels(rendered(pattern, 14)), model, undefined, 100).observation;
    expect(visible.squares.map(s => s.state)).toEqual(pattern);
    const moved = positionPattern(play(start.fen(), 'e4').fen());
    const translated = classify(describePixels(rendered(moved, 9)), model, undefined, 200).observation;
    expect(translated.squares.map(s => s.state)).toEqual(moved);
    expect(legalMatches(start, translated.squares).map(m => m.san)).toEqual(['e4']);
    expect(classify(describePixels(rendered(pattern, 0, true)), model, undefined, 250).observation.occluded).toBe(true);
    expect(classify(describePixels(rendered(pattern, 0, false, 9)), model, undefined, 250).observation.shifted).toBe(true);
  });
  it.each([
    [start.fen(), ['e4'], 'e4'],
    [start.fen(), ['e4', 'd5', 'exd5'], 'exd5'],
    ['r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', ['O-O'], 'O-O'],
    ['r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1', ['O-O-O'], 'O-O-O'],
    [start.fen(), ['e4', 'a6', 'e5', 'd5', 'exd6'], 'exd6'],
  ])('recognizes %s %j', (fen, moves, last) => {
    const game = play(fen, ...moves.slice(0, -1));
    const next = play(game.fen(), last);
    const tracker = new MoveTracker();
    expect(settle(tracker, game, next.fen()).moves?.map(m => m.san)).toEqual([last]);
    expect(settle(tracker, next, next.fen(), 650).state).toBe('IDLE');
  });
  it('tolerates the measured static-camera noise while catching local piece motion', () => {
    const startFrame = describePixels(rendered(pattern));
    const noise = { ...startFrame, samples: startFrame.samples.slice() };
    for (let i = 0; i < noise.samples.length; i += 87) noise.samples[i] += 24;
    expect(scanMovement(noise, startFrame)).toBe(false);
    expect(scanMovement(describePixels(rendered(pattern, 24)), startFrame)).toBe(false);
    expect(scanMovement(describePixels(rendered(positionPattern(play(start.fen(), 'e4').fen()))), startFrame)).toBe(true);
  });
  it('samples the same colors and alignment edges without materializing the corrected board', () => {
    const data = rendered(pattern, 8, false, 3);
    const corners = [{ x: 0.06, y: 0.08 }, { x: 0.92, y: 0.04 }, { x: 0.94, y: 0.91 }, { x: 0.08, y: 0.95 }];
    const lookup = warpMap(homography(UNIT, oriented(corners, 90)), 640, 640);
    const sparse = describePixels(data, lookup);
    const complete = describePixels(warp(data, lookup));
    expect(sparse.samples).toEqual(complete.samples);
    expect(sparse.edges).toEqual(complete.edges);
    expect(classify(sparse, model, undefined, 100).observation)
      .toEqual(classify(complete, model, undefined, 100).observation);
  });
  it('does not treat the shadow at the rim of the vacated e2 square as a piece', () => {
    const position = play(start.fen(), 'e4');
    const shape = describePixels(rendered(positionPattern(position.fen())));
    const e2 = 52 * 100 * 3;
    for (const p of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20]) shape.samples[e2 + p * 3] += 29;
    const image = classify(shape, model, undefined, 100).observation;
    expect(image.squares[52].state).toBe('-');
    const tracker = new MoveTracker();
    const result = [0, 250, 670, 1100].map(stamp => tracker.submit(start, { ...image, stamp }));
    expect(result.find(x => x.state === 'CONFIRMED')?.moves?.map(x => x.san)).toEqual(['e4']);
  });
  it('ignores the measured edge shadow with only two occupied center samples', () => {
    const position = pattern.map((state, i) => i === 54 ? '-' : state);
    const shape = describePixels(rendered(position));
    const g2 = 54 * 100 * 3;
    for (let p = 0; p < 100; p++) shape.samples[g2 + p * 3] += 4;
    for (const p of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 19, 20, 29, 30, 22, 23]) {
      shape.samples[g2 + p * 3] += 100;
    }
    const reference = describePixels(rendered(position));
    const entry = classify(shape, { ...model, reference }, undefined, 100).observation.squares[54];
    expect(entry.state).toBe('-');
  });
  it('annotates a verified FEN with a real foreground box for each piece class', () => {
    const boxes = autoAnnotate(describePixels(rendered(pattern)), model, start.fen());
    expect(boxes).toHaveLength(32);
    expect(new Set(boxes!.map(box => box.label)).size).toBe(classNames.length);
    expect(yoloLabels(boxes!).trim().split('\n')).toHaveLength(32);
    expect(boxes!.every(box => box.width > 0.03 && box.height > 0.03 && box.x < 1 && box.y < 1)).toBe(true);
    expect(autoAnnotate(describePixels(rendered(pattern)), model, play(start.fen(), 'e4').fen())).toBeNull();
  });
  it('requires actual color evidence for capture and operator choice for all promotion pieces', () => {
    const game = play(start.fen(), 'e4', 'd5');
    const next = play(game.fen(), 'exd5');
    const observed = reading(next.fen(), 0);
    observed.squares[27].state = '?';
    expect(legalMatches(game, observed.squares)).toHaveLength(0);
    const promotion = new Chess('4k3/P7/8/8/8/8/8/4K3 w - - 0 1');
    const update = settle(new MoveTracker(), promotion, play(promotion.fen(), 'a8=N').fen());
    expect(update.state).toBe('AMBIGUOUS');
    expect(update.candidates?.map(path => path[0].promotion).sort()).toEqual(['b', 'n', 'q', 'r']);
  });
  it('suppresses occlusion, rejects illegal transitions, and locks on alignment loss', () => {
    const tracker = new MoveTracker();
    const next = play(start.fen(), 'e4');
    for (const stamp of [0, 100, 200, 400, 700]) {
      expect(tracker.submit(start, reading(next.fen(), stamp, { occluded: true })).state).toBe('OCCLUDED');
    }
    expect(settle(tracker, start, 'rnbqkbnr/pppppppp/8/8/8/4p3/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 900).state).toBe('ILLEGAL');
    expect(tracker.submit(start, reading(next.fen(), 1400, { shifted: true })).state).toBe('SETTLING');
    expect(tracker.submit(start, reading(next.fen(), 2100, { shifted: true })).state).toBe('RECALIBRATION_REQUIRED');
    expect(tracker.submit(start, reading(next.fen(), 2300)).state).toBe('RECALIBRATION_REQUIRED');
  });
  it('uses two clear source and destination readings for a confident quiet move', () => {
    const tracker = new MoveTracker();
    const next = play(start.fen(), 'e4');
    const early = (stamp: number) => {
      const observation = reading(next.fen(), stamp);
      observation.squares[52].difference = 2;
      return observation;
    };
    expect(tracker.submit(start, early(100)).moves).toBeUndefined();
    const detected = tracker.submit(start, early(155));
    expect(detected.moves?.map(move => move.san)).toEqual(['e4']);
    expect(detected.evidenceStamps).toEqual([100]);
    expect(tracker.submit(start, early(210)).moves).toBeUndefined();
  });
  it('holds the fast path for a source alone, uncertain shadows, and occlusion', () => {
    const next = play(start.fen(), 'e4');
    for (const input of ['source', 'shadow', 'occluded']) {
      const tracker = new MoveTracker();
      if (input === 'occluded') tracker.submit(start, reading(start.fen(), 30, { occluded: true }));
      for (const stamp of [100, 150]) {
        const observation = reading(next.fen(), stamp);
        observation.squares[52].difference = input === 'shadow' ? 19 : 2;
        if (input === 'source') observation.squares[36].state = '-';
        expect(tracker.submit(start, observation).moves).toBeUndefined();
      }
    }
  });
  it('uses a full periodic sweep while refreshing changed and newly committed ROIs', () => {
    const tracker = new RoiClassifier();
    tracker.setPosition(pattern);
    const original = describePixels(rendered(pattern));
    expect(tracker.inspect(original, model, 0).refreshed).toBe(64);
    expect(tracker.inspect(original, model, 40).refreshed).toBeLessThan(64);
    const next = positionPattern(play(start.fen(), 'e4').fen());
    const moved = describePixels(rendered(next));
    const changes = tracker.inspect(moved, model, 90);
    expect([changes.squares[52].state, changes.squares[36].state]).toEqual(['-', 'w']);
    tracker.setPosition(next);
    expect(tracker.inspect(moved, model, 130).refreshed).toBeGreaterThanOrEqual(2);
    expect(tracker.inspect(moved, model, 240).refreshed).toBe(64);
  });
  it('starts Black at the first White evidence and charges only the player on move', () => {
    const armed = makeClock(5, 2, 'w', true);
    const afterWhite = confirmPhysicalTurn(armed, 'w', 'b', 700, true);
    expect(afterWhite).toMatchObject({ active: 'b', ms: { w: 300000, b: 300000 }, since: 700, started: true });
    const afterBlack = confirmPhysicalTurn(afterWhite, 'b', 'w', 1500, false);
    expect(afterBlack).toMatchObject({ active: 'w', ms: { w: 300000, b: 301200 }, since: 1500 });
    expect(confirmPhysicalTurn(pauseClock(afterBlack, 1600), 'w', 'b', 1700, false).since).toBeNull();
  });
  it('retains motion onset separately from stable position evidence and confirmation', () => {
    const tracker = new MoveTracker();
    tracker.submit(start, reading(start.fen(), 100, { motion: 0.12 }));
    const next = play(start.fen(), 'e4');
    const update = settle(tracker, start, next.fen(), 180);
    expect(update.moves?.map(move => move.san)).toEqual(['e4']);
    expect(update.motionAt).toBe(100);
    expect(update.evidenceStamps).toEqual([180]);
    expect(update.latency).toBeGreaterThanOrEqual(330);
  });
  it('recovers only a witnessed sequence and otherwise requests confirmation', () => {
    const first = play(start.fen(), 'e4');
    const next = play(first.fen(), 'e5');
    const tracker = new MoveTracker();
    expect(settle(tracker, start, next.fen()).state).toBe('AMBIGUOUS');
    tracker.reset();
    tracker.submit(start, reading(first.fen(), 50));
    tracker.submit(start, reading(first.fen(), 280));
    const recovered = settle(tracker, start, next.fen(), 360);
    expect(recovered.moves?.map(m => m.san)).toEqual(['e4', 'e5']);
    expect(recovered.evidenceStamps).toEqual([280, 360]);
    expect(recovered.moveStamps).toEqual([280, 360]);
  });
  it.each([1000, 750, 500, 250])('replays a %i ms pair with two legal records and distinct clock handoffs', interval => {
    const game = new Chess();
    const first = play(game.fen(), 'e4');
    const second = play(first.fen(), 'e5');
    const tracker = new MoveTracker();
    const handoffs: Array<{ san: string; stamp: number; active: string }> = [];
    let clock = resumeClock(makeClock(5, 0, 'w', true), 0);
    for (let stamp = 0; stamp <= interval + 700; stamp += 50) {
      const observed = stamp < 100 ? start : stamp < 100 + interval ? first : second;
      const update = tracker.submit(game, reading(observed.fen(), stamp));
      update.moves?.forEach((move, index) => {
        const at = update.moveStamps?.[index] ?? stamp;
        game.move(move.lan);
        clock = pressClock(clock, move.color, game.turn(), at);
        handoffs.push({ san: move.san, stamp: at, active: clock.active });
      });
    }
    expect(handoffs.map(({ san, active }) => [san, active])).toEqual([['e4', 'b'], ['e5', 'w']]);
    expect(handoffs[1].stamp).toBeGreaterThan(handoffs[0].stamp);
    expect(clock.ms.w).toBeLessThan(300000);
    expect(clock.ms.b).toBeLessThan(300000);
    expect(game.fen()).toBe(second.fen());
  });
  it('replays Fool’s Mate from start through terminal SAN with no repeated move', () => {
    const game = new Chess();
    const tracker = new MoveTracker();
    for (const [index, san] of ['f3', 'e5', 'g4', 'Qh4#'].entries()) {
      const next = play(game.fen(), san);
      const update = settle(tracker, game, next.fen(), index * 800);
      expect(update.moves?.map(move => move.san)).toEqual([san]);
      game.move(update.moves![0].lan);
    }
    expect(game.isCheckmate()).toBe(true);
    expect(game.history()).toEqual(['f3', 'e5', 'g4', 'Qh4#']);
  });
  it('keeps rule history for mate, stalemate, repetition, fifty-move and insufficient material', () => {
    expect(play(start.fen(), 'f3', 'e5', 'g4', 'Qh4#').isCheckmate()).toBe(true);
    expect(new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').isStalemate()).toBe(true);
    expect(play(start.fen(), 'Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8').isThreefoldRepetition()).toBe(true);
    expect(new Chess('r3k3/8/8/8/8/8/8/4K2R w - - 100 60').isDrawByFiftyMoves()).toBe(true);
    expect(new Chess('4k3/8/8/8/8/8/8/4K3 b - - 0 1').isInsufficientMaterial()).toBe(true);
  });
});

describe('clock, PGN and camera lifecycle', () => {
  beforeEach(() => {
    const items = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => items.set(k, v) });
  });
  it('switches elapsed time and Fischer gain exactly once, pauses and flags', () => {
    let clock = resumeClock(makeClock(1, 2), 100);
    clock = pressClock(clock, 'w', 'b', 1600);
    expect(clock.ms).toEqual({ w: 60500, b: 60000 });
    expect(pressClock(clock, 'w', 'b', 1600)).toEqual(clock);
    clock = pauseClock(clock, 2025);
    expect(snapshot(clock, 100000).ms.b).toBe(59575);
    clock = resumeClock(correctClock(clock, 60000, 800, 'b', 2100), 2200);
    expect(snapshot(clock, 3500).flagged).toBe('b');
  });
  it('restores a PGN using its own starting FEN, move metadata and paused clock', async () => {
    const game = parsePgn('[SetUp "1"]\n[FEN "4k3/P7/8/8/8/8/8/4K3 w - - 0 8"]\n\n8. a8=R+ *');
    const session = newSession('manual', game);
    session.clock = resumeClock(session.clock, 100);
    expect(saveActive(session, 600)).toBe(true);
    const restored = restoreActive();
    expect(restored.clock.since).toBeNull();
    expect(restored.clock.ms.b).toBe(299500);
    expect(parsePgn(restored.pgn).history()).toEqual(['a8=R+']);
    await saveGame(restored);
    const backup = deserializeBackup(JSON.stringify({ version: 1, games: [restored] }));
    await restoreGames(backup);
    expect((await listGames()).find(g => g.id === restored.id)?.pgn).toBe(restored.pgn);
    expect(() => deserializeBackup(JSON.stringify({ version: 1, games: [{ ...restored, records: [] }] }))).toThrow();
  });
  it('falls back on unsupported resolution and preserves the device selection', async () => {
    const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
    const stop = vi.fn();
    const getUserMedia = vi.fn().mockRejectedValueOnce(new DOMException('', 'OverconstrainedError')).mockResolvedValue(stream);
    await expect(openCamera({ getUserMedia } as unknown as MediaDevices, { deviceId: 'usb', size: 0, fps: 60 })).resolves.toBe(stream);
    expect(getUserMedia.mock.calls[1][0].video).toMatchObject({ width: { exact: 1920 }, deviceId: { exact: 'usb' }, frameRate: { ideal: 60 } });
    stopStream(stream);
    expect(stop).toHaveBeenCalledOnce();
    expect(cameraIssue(new DOMException('', 'NotAllowedError'))).toBe('denied');
    expect(cameraIssue(new DOMException('', 'NotFoundError'))).toBe('missing');
  });
  it('parses Stockfish UCI mate and centipawn scores from White’s perspective', () => {
    expect(parseEvaluation('info depth 12 score mate -3 pv e7e5', false)).toMatchObject({ mate: 3, best: 'e7e5' });
    expect(parseEvaluation('info depth 12 score cp 31 pv e2e4', false)).toMatchObject({ cp: -31 });
    expect(parseEvaluation('info depth 12 score cp 31 upperbound', true)).toBeNull();
  });
});

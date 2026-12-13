import { Chess, type Move } from 'chess.js';
import { squareAt } from './geometry';
import type { Observation, SquareFeature, SquareState } from './vision';

export type TrackingState = 'IDLE' | 'MOTION' | 'SETTLING' | 'CANDIDATE' | 'CONFIRMED' |
  'AMBIGUOUS' | 'OCCLUDED' | 'ILLEGAL' | 'CAMERA_LOST' | 'RECALIBRATION_REQUIRED';
export type TrackerUpdate = { state: TrackingState; moves?: Move[]; candidates?: Move[][]; latency?: number; moveStamps?: number[]; evidenceStamps?: Array<number | undefined>; motionAt?: number };

export function positionPattern(fen: string): SquareState[] {
  return [...fen.split(' ')[0].replaceAll('/', '')].flatMap<SquareState>(part =>
    /^[1-8]$/.test(part) ? Array<SquareState>(Number(part)).fill('-') : [part.toUpperCase() === part ? 'w' : 'b']);
}

export function legalMatches(game: Chess, squares: SquareFeature[], baseline?: SquareFeature[]) {
  const before = positionPattern(game.fen());
  return game.moves({ verbose: true }).filter(move => match(positionPattern(move.after), squares, before, baseline));
}

function match(expected: SquareState[], squares: SquareFeature[], before: SquareState[], baseline?: SquareFeature[]) {
  let uncertain = 0;
  return expected.every((value, i) => {
    const square = squares[i];
    if (square.state === value) {
      if (baseline && before[i] !== '-' && value !== '-' && before[i] !== value) {
        const previous = baseline[i];
        return square.confidence >= 0.25 && (previous.state === before[i] ||
          Math.abs(previous.difference - square.difference) >= 4 || square.motion > 0.12);
      }
      return true;
    }
    if (value !== before[i] || (square.state !== '*' && (square.state !== '?' || value === '-'))) return false;
    uncertain++;
    return uncertain < 3;
  });
}

function clearQuietMove(game: Chess, before: SquareState[], previous: Observation, current: Observation): Move | undefined {
  let from = -1, to = -1;
  const color = game.turn();
  for (let i = 0; i < 64; i++) {
    const square = current.squares[i];
    if (square.state === '?' || square.state === '*') return;
    if (square.state === before[i]) continue;
    if (previous.squares[i].state !== square.state || square.motion > 0.10) return;
    if (from === -1 && before[i] === color && square.state === '-' && [square, previous.squares[i]]
      .every(read => read.confidence >= 0.70 && read.difference < 14)) from = i;
    else if (to === -1 && before[i] === '-' && square.state === color && [square, previous.squares[i]]
      .every(read => read.confidence >= 0.48 && read.occupancy >= 0.20)) to = i;
    else return;
  }
  if (from === -1 || to === -1) return;
  const fromSquare = squareAt(from), toSquare = squareAt(to);
  // If kingside or queenside castling is still possible, its rook may be in transit.
  const rights = game.getCastlingRights(color);
  const home = color === 'w' ? '1' : '8';
  if ((rights.k && fromSquare === 'h' + home && toSquare === 'f' + home) ||
      (rights.q && fromSquare === 'a' + home && toSquare === 'd' + home)) return;
  const candidates = game.moves({ square: fromSquare as Move['from'], verbose: true }).filter(move =>
    move.to === toSquare && !move.captured && !move.promotion && !move.isKingsideCastle() && !move.isQueensideCastle());
  return candidates.length === 1 ? candidates[0] : undefined;
}

const same = (a: Observation, b: Observation) => a.squares.every((s, i) => s.state === b.squares[i].state);

export class MoveTracker {
  private recent: Observation[] = [];
  private stableAt = 0;
  private stableFrames = 0;
  private needsLongVerification = false;
  private motionAt: number | undefined;
  private shiftedAt: number | undefined;
  private locked = false;
  private baseline?: SquareFeature[];
  private signature = '';
  private lastCommittedFen = '';
  private committedAt = -Infinity;
  private recovery?: { key: string; result: TrackerUpdate };

  reset(baseline?: SquareFeature[]) {
    this.recent = [];
    this.stableAt = 0;
    this.stableFrames = 0;
    this.needsLongVerification = false;
    this.motionAt = undefined;
    this.shiftedAt = undefined;
    this.locked = false;
    this.baseline = baseline;
    this.signature = '';
    this.lastCommittedFen = '';
    this.committedAt = -Infinity;
    this.recovery = undefined;
  }

  submit(game: Chess, reading: Observation): TrackerUpdate {
    if (this.locked) return { state: 'RECALIBRATION_REQUIRED' };
    if (reading.shifted && reading.motion < 0.055) {
      this.shiftedAt ??= reading.stamp;
      this.needsLongVerification = true;
      this.motionAt = undefined;
      this.stableAt = reading.stamp;
      this.signature = '';
      this.recovery = undefined;
      if (reading.stamp - this.shiftedAt >= 650) {
        this.locked = true;
        return { state: 'RECALIBRATION_REQUIRED' };
      }
      return { state: 'SETTLING' };
    }
    this.shiftedAt = undefined;
    const previous = this.recent.at(-1);
    if (previous && reading.stamp <= previous.stamp) return { state: 'SETTLING' };
    if (previous && reading.stamp - previous.stamp > 650) this.motionAt = undefined;
    this.recent.push(reading);
    while (this.recent.length > 96 || this.recent[0].stamp < reading.stamp - 2600) this.recent.shift();
    if (reading.occluded || reading.motion > 0.035) {
      this.motionAt ??= reading.stamp;
      if (reading.occluded || reading.shifted) this.needsLongVerification = true;
      this.stableAt = reading.stamp;
      this.signature = '';
      this.recovery = undefined;
      return { state: reading.occluded ? 'OCCLUDED' : 'MOTION' };
    }
    const expected = positionPattern(game.fen());
    const signature = reading.squares.map((square, i) =>
      square.state === '*' || square.state === '?' && expected[i] !== '-' ? expected[i] : square.state).join('');
    if (signature !== this.signature || (previous && reading.stamp - previous.stamp > 650)) {
      this.signature = signature;
      this.stableAt = reading.stamp;
      this.stableFrames = 0;
    }
    const duration = reading.stamp - this.stableAt;
    this.stableFrames++;
    if (this.stableFrames === 2 && !this.needsLongVerification && previous && previous.stamp === this.stableAt &&
      duration >= 24 && duration <= 180 && !previous.shifted && !reading.shifted &&
      !previous.occluded && game.fen() !== this.lastCommittedFen && !game.isGameOver()) {
      const fast = clearQuietMove(game, expected, previous, reading);
      if (fast) return this.confirm(game, [fast], reading, duration);
    }
    if (this.stableFrames < 3 || duration < 160) return { state: 'SETTLING' };
    if (match(expected, reading.squares, expected)) {
      this.baseline = reading.squares;
      this.needsLongVerification = false;
      this.motionAt = undefined;
      return { state: 'IDLE' };
    }
    if (duration < 330) return { state: 'CANDIDATE' };
    if (game.isGameOver() || game.fen() === this.lastCommittedFen) return { state: 'IDLE' };
    const legal = legalMatches(game, reading.squares, this.baseline);
    if (legal.length === 1) return this.confirm(game, legal, reading, duration);
    if (legal.length > 1) return { state: 'AMBIGUOUS', candidates: legal.map(move => [move]), evidenceStamps: [this.stableAt], motionAt: this.motionAt };

    const key = game.fen() + ':' + signature + ':' + this.stableAt;
    if (this.recovery?.key === key) return this.recovery.result;
    const recovery = this.recover(game, reading);
    if (recovery.proven.length === 1) return this.confirm(game, recovery.proven[0].moves, reading, duration, [recovery.proven[0].stamp, this.stableAt]);
    const result: TrackerUpdate = recovery.possible.length
      ? { state: 'AMBIGUOUS', candidates: recovery.possible.slice(0, 8), evidenceStamps: [undefined, this.stableAt], motionAt: this.motionAt }
      : { state: 'ILLEGAL' };
    this.recovery = { key, result };
    return result;
  }

  private confirm(game: Chess, moves: Move[], reading: Observation, latency: number, moveStamps?: number[]): TrackerUpdate {
    this.lastCommittedFen = game.fen();
    this.committedAt = reading.stamp;
    this.baseline = reading.squares;
    this.recent = [];
    this.signature = '';
    const evidenceStamps = moveStamps ?? [this.stableAt];
    const motionAt = this.motionAt;
    this.motionAt = undefined;
    this.needsLongVerification = false;
    return { state: 'CONFIRMED', moves, latency, moveStamps: evidenceStamps, evidenceStamps, motionAt };
  }

  private recover(game: Chess, reading: Observation) {
    const proven: Array<{ moves: Move[]; stamp: number }> = [], possible: Move[][] = [];
    const frames = this.recent.filter((f, i, all) => {
      const previous = all[i - 1];
      return previous && previous.stamp >= this.committedAt && f.stamp < this.stableAt &&
        f.stamp - previous.stamp <= 400 && !f.shifted && !previous.shifted && !f.occluded && !previous.occluded &&
        f.motion < 0.035 && previous.motion < 0.035 && same(f, previous);
    });
    const initial = positionPattern(game.fen());
    for (const first of game.moves({ verbose: true })) {
      const middle = positionPattern(first.after);
      const afterOne = new Chess(first.after);
      if (afterOne.isGameOver()) continue;
      const witnessed = frames.find(f => match(middle, f.squares, initial, this.baseline));
      for (const second of afterOne.moves({ verbose: true })) {
        if (!match(positionPattern(second.after), reading.squares, middle)) continue;
        const sequence = [first, second];
        possible.push(sequence);
        if (witnessed) proven.push({ moves: sequence, stamp: witnessed.stamp });
      }
    }
    return { proven, possible };
  }
}

export function changedSquares(fen: string, observation: Observation) {
  return positionPattern(fen).flatMap((value, i) =>
    observation.squares[i].state !== value ? [squareAt(i)] : []);
}

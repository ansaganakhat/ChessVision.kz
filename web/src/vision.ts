import { BOARD_SIZE } from './geometry';

export type PieceColor = 'w' | 'b';
export type SquareState = PieceColor | '-' | '?' | '*';
export type SquareFeature = { state: SquareState; occupancy: number; confidence: number; difference: number; motion: number };
export type Descriptor = { samples: Float32Array; edges: Float32Array };
type Cluster = { mean: number[]; scale: number[] };
export type VisionModel = { reference: Descriptor; white: Cluster; black: Cluster; threshold: number };
export type Observation = {
  squares: SquareFeature[]; stamp: number; motion: number; occluded: boolean; shifted: boolean; refreshed?: number;
};
export type PieceIdentity = { square: number; color: PieceColor; piece: 'p' | 'n' | 'b' | 'r' | 'q' | 'k'; confidence: number };
export interface PieceModelAdapter {
  predict(rgba: Uint8ClampedArray, size: number): Promise<PieceIdentity[]>;
}

const step = 10;
const sampleCount = step * step;
const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const luma = (r: number, g: number, b: number) => r * 0.299 + g * 0.587 + b * 0.114;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const cell = BOARD_SIZE / 8;
const offsets = Array.from({ length: 64 * sampleCount }, (_, i) => {
  const s = Math.floor(i / sampleCount), p = i % sampleCount;
  const x = (s % 8) * cell + 10 + (p % step) * 6.55;
  const y = Math.floor(s / 8) * cell + 10 + Math.floor(p / step) * 6.55;
  return (Math.round(y) * BOARD_SIZE + Math.round(x)) * 4;
});
const rim = Array.from({ length: sampleCount }, (_, i) => i).filter(i =>
  i % step === 0 || i % step === step - 1 || i < step || i >= sampleCount - step);

export function describe(data: Uint8ClampedArray, sourceOffsets?: Uint32Array,
  target: Descriptor = { samples: new Float32Array(offsets.length * 3), edges: new Float32Array(14 * 8 * 2) }): Descriptor {
  const { samples, edges } = target;
  offsets.forEach((offset, i) => {
    const at = sourceOffsets ? sourceOffsets[offset >>> 2] : offset;
    const r = data[at], g = data[at + 1], b = data[at + 2];
    samples[i * 3] = luma(r, g, b);
    samples[i * 3 + 1] = (r - g) * 0.8;
    samples[i * 3 + 2] = (b - g) * 0.8;
  });
  const gray = (x: number, y: number) => {
    const index = y * BOARD_SIZE + x;
    const j = sourceOffsets ? sourceOffsets[index] : index * 4;
    return luma(data[j], data[j + 1], data[j + 2]);
  };
  for (let axis = 0; axis < 2; axis++) for (let line = 1; line < 8; line++) for (let tile = 0; tile < 8; tile++) {
    const across = line * cell, along = tile * cell + cell / 2;
    let strongest = 0, shift = 0;
    for (let d = -15; d <= 15; d++) {
      let change = 0;
      for (const p of [-18, -9, 0, 9, 18]) {
        change += axis === 0 ? gray(across + d + 2, along + p) - gray(across + d - 2, along + p)
          : gray(along + p, across + d + 2) - gray(along + p, across + d - 2);
      }
      if (Math.abs(change) > Math.abs(strongest)) { strongest = change; shift = d; }
    }
    const i = ((axis * 7 + line - 1) * 8 + tile) * 2;
    edges[i] = shift;
    edges[i + 1] = strongest / 5;
  }
  return { samples, edges };
}

export function average(frames: Descriptor[]): Descriptor {
  const samples = new Float32Array(frames[0].samples.length);
  for (const frame of frames) for (let i = 0; i < samples.length; i++) samples[i] += frame.samples[i] / frames.length;
  return { samples, edges: frames[Math.floor(frames.length / 2)].edges };
}

function normalize(current: Float32Array, reference: Float32Array, adjusted: Float32Array = new Float32Array(current.length)) {
  const biases = [[], [], []] as number[][];
  for (let s = 0; s < 64; s++) for (const p of rim) {
    const at = (s * sampleCount + p) * 3;
    if (p % 3 !== s % 3) continue;
    for (let c = 0; c < 3; c++) biases[c].push(current[at + c] - reference[at + c]);
  }
  const shift = biases.map(values => clamp(median(values), -53, 53));
  for (let i = 0; i < current.length; i++) adjusted[i] = current[i] - shift[i % 3];
  return adjusted;
}

function extract(samples: Float32Array, reference: Float32Array, threshold: number, previous?: Float32Array) {
  return Array.from({ length: 64 }, (_, square) => extractSquare(samples, reference, threshold, square, previous));
}

function extractSquare(samples: Float32Array, reference: Float32Array, threshold: number, square: number, previous?: Float32Array) {
  const channels = [[], [], []] as number[][];
  const central = [[], [], []] as number[][];
  let sum = 0, covered = 0, moving = 0;
  for (let p = 0; p < sampleCount; p++) {
    const i = (square * sampleCount + p) * 3;
    const dy = samples[i] - reference[i];
    const du = samples[i + 1] - reference[i + 1], dv = samples[i + 2] - reference[i + 2];
    const delta = Math.sqrt(dy * dy + du * du + dv * dv);
    sum += Math.min(100, delta);
    if (delta > threshold) {
      covered += 1;
      const x = p % step, y = Math.floor(p / step);
      const centered = x >= 2 && x <= 7 && y >= 2 && y <= 7;
      for (let c = 0; c < 3; c++) {
        channels[c].push(samples[i + c]);
        if (centered) central[c].push(samples[i + c]);
      }
    }
    if (previous) {
      const y = samples[i] - previous[i];
      const u = samples[i + 1] - previous[i + 1], v = samples[i + 2] - previous[i + 2];
      if (y * y + u * u + v * v > 576) moving++;
    }
  }
  return { occupancy: covered / sampleCount, centered: central[0].length, difference: sum / sampleCount, motion: moving / sampleCount, color: (central[0].length >= 8 ? central : channels).map(median) };
}

function cluster(features: number[][]): Cluster {
  const mean = [0, 1, 2].map(c => median(features.map(v => v[c])));
  return { mean, scale: mean.map((m, c) => Math.max(c === 0 ? 15 : 10, median(features.map(v => Math.abs(v[c] - m))) * 2.5)) };
}
function distance(feature: number[], target: Cluster) {
  return Math.hypot(...feature.map((n, i) => (n - target.mean[i]) / target.scale[i]));
}

export function calibrate(reference: Descriptor, starting: Descriptor, pattern: SquareState[]): VisionModel | null {
  const normalized = normalize(starting.samples, reference.samples);
  let best: VisionModel | null = null;
  let bestScore = -Infinity;
  for (const threshold of [25, 22, 19, 28, 32, 16, 14]) {
    const features = extract(normalized, reference.samples, threshold);
    const white = features.filter((f, i) => pattern[i] === 'w' && f.occupancy >= 0.11);
    const black = features.filter((f, i) => pattern[i] === 'b' && f.occupancy >= 0.11);
    if (white.length !== 16 || black.length !== 16) continue;
    const model = { reference, threshold, white: cluster(white.map(f => f.color)), black: cluster(black.map(f => f.color)) };
    const scores = scoreFeatures(features, model);
    if (!scores.every((s, i) => s.state === pattern[i])) continue;
    const weakestColor = Math.min(...scores.filter(s => s.state !== '-').map(s => s.confidence));
    const maximumBackground = Math.max(...scores.filter(s => s.state === '-').map(s => s.occupancy));
    const score = weakestColor - maximumBackground * 2;
    if (score > bestScore) { best = model; bestScore = score; }
  }
  return best;
}

function scoreFeatures(features: ReturnType<typeof extract>, model: VisionModel): SquareFeature[] {
  return features.map(feature => scoreSquare(feature, model));
}

function scoreSquare({ occupancy, centered, difference, motion, color }: ReturnType<typeof extractSquare>, model: VisionModel): SquareFeature {
  // A nearby piece can cast a weak shadow into the rim of an empty square.
  const rimShadow = centered <= 7 && occupancy < 0.24 && difference < 22;
  if (occupancy <= 0.075 || rimShadow) return { state: '-', occupancy, difference, motion,
    confidence: Math.max(0.25, 1 - occupancy * 5) };
  if (occupancy < 0.10) return { state: '*', occupancy, difference, motion, confidence: 0 };
  const dw = distance(color, model.white), db = distance(color, model.black);
  const confidence = Math.abs(dw - db) / Math.max(dw + db, 1);
  const state = confidence < 0.22 || Math.min(dw, db) > 5.4 ? '?' : dw < db ? 'w' : 'b';
  return { state, occupancy, difference, motion, confidence };
}

function displaced(reference: Float32Array, current: Float32Array) {
  for (let axis = 0; axis < 2; axis++) {
    const offsets: number[] = [];
    let available = 0;
    for (let i = axis * 112; i < (axis + 1) * 112; i += 2) {
      if (Math.abs(reference[i + 1]) < 28 || Math.abs(reference[i]) > 10) continue;
      available++;
      if (Math.abs(current[i + 1]) < 20 || Math.sign(current[i + 1]) !== Math.sign(reference[i + 1])) continue;
      offsets.push(current[i] - reference[i]);
    }
    if (available >= 16 && (offsets.length / available < 0.42 ||
      (offsets.length >= 12 && Math.abs(median(offsets)) >= 5))) return true;
  }
  return false;
}

export function classify(current: Descriptor, model: VisionModel, previous: Float32Array | undefined, stamp: number) {
  const samples = normalize(current.samples, model.reference.samples);
  const squares = scoreFeatures(extract(samples, model.reference.samples, model.threshold, previous), model);
  return { observation: assess(squares, stamp, displaced(model.reference.edges, current.edges)), samples };
}

function assess(squares: SquareFeature[], stamp: number, shifted: boolean, refreshed = 64): Observation {
  const motion = squares.reduce((total, square) => total + square.motion, 0) / 64;
  const filled = squares.filter(square => square.occupancy > 0.73).length;
  const excessive = squares.filter(square => square.state !== '-' && square.state !== '*').length > 34;
  const uncertain = squares.filter(square => square.state === '?' || square.state === '*').length > 12;
  const occluded = motion > 0.20 || filled >= 9 || excessive || uncertain;
  return { squares, stamp, motion, occluded, shifted, refreshed };
}

/** The cache is compared to its last classified anchor so small changes cannot accumulate invisibly. */
export class RoiClassifier {
  private previous?: Float32Array;
  private scratch: Float32Array = new Float32Array(offsets.length * 3);
  private anchor = new Float32Array(offsets.length * 3);
  private cached: SquareFeature[] = [];
  private expected?: SquareState[];
  private lastFull = -Infinity;
  private refresh = new Uint8Array(64);

  setPosition(pattern: SquareState[]) {
    for (let i = 0; i < 64; i++) if (this.expected?.[i] !== pattern[i]) this.refresh[i] = 1;
    this.expected = pattern;
  }

  inspect(current: Descriptor, model: VisionModel, stamp: number): Observation {
    const samples = normalize(current.samples, model.reference.samples, this.scratch);
    const shifted = displaced(model.reference.edges, current.edges);
    const full = shifted || stamp - this.lastFull >= 240 || !this.previous;
    if (full) this.lastFull = stamp;

    let refreshed = 0;
    const squares: SquareFeature[] = [];
    for (let square = 0; square < 64; square++) {
      const start = square * sampleCount * 3;
      const end = start + sampleCount * 3;
      const cached = this.cached[square];
      let compare = !full && !this.refresh[square] && !!cached && cached.state === this.expected?.[square] &&
        (cached.state === '-' ? cached.occupancy <= 0.055 : cached.confidence >= 0.55 && cached.occupancy >= 0.28);
      for (let i = start; compare && i < end; i++) compare = Math.abs(samples[i] - this.anchor[i]) <= 3;
      if (compare) {
        squares.push(cached.motion ? { ...cached, motion: 0 } : cached);
      } else {
        const result = scoreSquare(extractSquare(samples, model.reference.samples, model.threshold, square, this.previous), model);
        squares.push(result);
        this.anchor.set(samples.subarray(start, end), start);
        this.refresh[square] = 0;
        refreshed++;
      }
    }

    this.cached = squares;
    this.scratch = this.previous ?? new Float32Array(samples.length);
    this.previous = samples;
    const observation = assess(squares, stamp, shifted, refreshed);
    if (observation.occluded) this.lastFull = -Infinity;
    return observation;
  }
}

export function scanMovement(current: Descriptor, previous: Descriptor) {
  const bias = median(Array.from({ length: 128 }, (_, i) =>
    current.samples[i * 150] - previous.samples[i * 150]));
  let changed = 0;
  for (let square = 0; square < 64; square++) {
    let local = 0;
    for (let p = 0; p < sampleCount; p++) {
      const index = (square * sampleCount + p) * 3;
      if (Math.abs(current.samples[index] - previous.samples[index] - bias) > 22) local++;
    }
    changed += local;
    if (local > 23) return true;
  }
  return changed > 0.035 * 64 * sampleCount;
}

/** The same camera-space foreground used for occupancy, retained as a sparse per-square mask. */
export function descriptorForeground(frame: Descriptor, model: VisionModel) {
  const reference = model.reference.samples;
  const samples = normalize(frame.samples, reference);
  return Array.from({ length: 64 }, (_, square) => {
    const mask = new Uint8Array(sampleCount);
    for (let p = 0; p < sampleCount; p++) {
      const at = (square * sampleCount + p) * 3;
      const y = samples[at] - reference[at];
      const u = samples[at + 1] - reference[at + 1], v = samples[at + 2] - reference[at + 2];
      mask[p] = Number(y * y + u * u + v * v > model.threshold * model.threshold);
    }
    return mask;
  });
}

export function looksEmpty(frame: Descriptor) {
  let populated = 0;
  for (let square = 0; square < 64; square++) {
    const begin = square * sampleCount * 3;
    const around = [0, 1, 2].map(c => median(rim.map(p => frame.samples[begin + p * 3 + c])));
    const distance = (p: number) => {
      const at = begin + p * 3;
      const y = frame.samples[at] - around[0], u = frame.samples[at + 1] - around[1], v = frame.samples[at + 2] - around[2];
      return Math.sqrt(y * y + u * u + v * v);
    };
    const sorted = rim.map(distance).sort((x, y) => x - y);
    const threshold = Math.max(24, sorted[Math.floor(sorted.length * 0.8)] + 17);
    let center = 0;
    for (let y = 2; y <= 7; y++) for (let x = 2; x <= 7; x++) if (distance(y * step + x) > threshold) center++;
    if (center >= 14) populated++;
  }
  // Some empty textured squares can look like a piece. The subsequent start scan still checks every square.
  return populated < 4;
}

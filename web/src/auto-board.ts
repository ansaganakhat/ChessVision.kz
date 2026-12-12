import { homography, UNIT, validCorners, type Frame, type Point } from './geometry';

type Axis = { angle: number; peaks: Array<{ at: number; vote: number }>; strength: number };
type Band = { first: number; last: number; score: number };
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

function luma(frame: Frame, x: number, y: number) {
  if (x < 0 || x >= frame.width || y < 0 || y >= frame.height) return NaN;
  const i = (Math.floor(y) * frame.width + Math.floor(x)) * 4;
  return frame.data[i] * 0.299 + frame.data[i + 1] * 0.587 + frame.data[i + 2] * 0.114;
}

function axes(frame: Frame) {
  const width = frame.width, height = frame.height;
  const centerX = width / 2, centerY = height / 2;
  const radius = Math.ceil(Math.hypot(centerX, centerY) / 2) + 2;
  const votes = Array.from({ length: 60 }, () => new Float32Array(radius * 2 + 1));
  const trig = votes.map((_, i) => [Math.cos(i * Math.PI / 60), Math.sin(i * Math.PI / 60)]);
  const stride = Math.max(2, Math.round(Math.max(width, height) / 480));
  for (let y = 2; y < height - 2; y += stride) for (let x = 2; x < width - 2; x += stride) {
    const dx = luma(frame, x + 2, y) - luma(frame, x - 2, y);
    const dy = luma(frame, x, y + 2) - luma(frame, x, y - 2);
    const magnitude = Math.hypot(dx, dy);
    if (magnitude < 28) continue;
    const raw = Math.round(Math.atan2(dy, dx) * 60 / Math.PI);
    for (let i = -2; i <= 2; i++) {
      const theta = (raw + i + 120) % 60;
      const [cos, sin] = trig[theta];
      const bin = radius + Math.round(((x - centerX) * cos + (y - centerY) * sin) / 2);
      votes[theta][bin] += Math.min(150, magnitude) / (1 + Math.abs(i) * 0.25);
    }
  }
  return votes.map((line, i): Axis => {
    const peaks = Array.from(line, (vote, j) => ({ vote, at: (j - radius) * 2 }))
      .filter((p, j) => j > 1 && j < line.length - 2 && p.vote > 0 &&
        p.vote > line[j - 1] && p.vote >= line[j + 1] && p.vote >= line[j - 2] && p.vote >= line[j + 2])
      .sort((a, b) => b.vote - a.vote).slice(0, 22);
    return { angle: i * Math.PI / 60, peaks, strength: peaks.slice(1, 7).reduce((s, p) => s + p.vote, 0) };
  });
}

function bands(axis: Axis, scale: number): Band[] {
  const guesses: Band[] = [];
  const strongest = axis.peaks[0]?.vote || 1;
  for (const a of axis.peaks.slice(0, 14)) for (const b of axis.peaks.slice(0, 14)) {
    if (b.at <= a.at) continue;
    for (let gaps = 1; gaps <= 7; gaps++) {
      const pitch = (b.at - a.at) / gaps;
      if (pitch < scale * 0.027 || pitch > scale * 0.16) continue;
      for (let index = 0; index <= 8 - gaps; index++) {
        const first = a.at - pitch * index;
        const scores = Array.from({ length: 9 }, (_, i) => {
          const expected = first + i * pitch;
          const radius = Math.max(3, pitch * 0.18);
          return Math.max(0, ...axis.peaks.map(p => Math.abs(p.at - expected) < radius
            ? Math.sqrt(p.vote / strongest) * (1 - Math.abs(p.at - expected) / (2 * radius)) : 0));
        });
        if (scores.slice(1, 8).filter(v => v > 0.18).length < 5) continue;
        const score = scores.reduce((sum, v, i) => sum + v * (i === 0 || i === 8 ? 0.35 : 1), 0);
        guesses.push({ first, last: first + pitch * 8, score });
      }
    }
  }
  const best: Band[] = [];
  for (const band of guesses.sort((a, b) => b.score - a.score)) {
    if (best.some(other => Math.abs(band.first - other.first) < scale * 0.017 &&
      Math.abs(band.last - other.last) < scale * 0.017)) continue;
    best.push(band);
    if (best.length === 7) break;
  }
  return best;
}

function quadrilateral(a: Axis, b: Axis, x: Band, y: Band, frame: Frame) {
  const ac = Math.cos(a.angle), as = Math.sin(a.angle);
  const bc = Math.cos(b.angle), bs = Math.sin(b.angle);
  const divisor = ac * bs - as * bc;
  const points = [[x.first, y.first], [x.last, y.first], [x.last, y.last], [x.first, y.last]].map(([u, v]) => ({
    x: 0.5 + (u * bs - as * v) / divisor / frame.width,
    y: 0.5 + (ac * v - u * bc) / divisor / frame.height,
  }));
  const i = points.reduce((best, p, j) => p.x + p.y < points[best].x + points[best].y ? j : best, 0);
  const ordered = [...points.slice(i), ...points.slice(0, i)];
  return ordered[1].x > ordered[3].x ? ordered : [ordered[0], ordered[3], ordered[2], ordered[1]];
}

function checkerScore(frame: Frame, corners: Point[]) {
  if (!validCorners(corners)) return { value: 0, support: 0, boundary: 0 };
  const matrix = homography(UNIT, corners);
  const [a, b, c, d, e, f, g, h, i] = matrix;
  function sample(x: number, y: number) {
    const z = g * x + h * y + i;
    return luma(frame, (a * x + b * y + c) / z * frame.width, (d * x + e * y + f) / z * frame.height);
  }
  let signed = 0, total = 0, strong = 0, count = 0;
  const groups = [0, 0, 0, 0];
  for (let boundary = 1; boundary < 8; boundary++) for (let tile = 0; tile < 8; tile++) {
    const edge = boundary / 8, center = (tile + 0.5) / 8, delta = 0.023;
    const sign = (tile + boundary) % 2 ? 1 : -1;
    const vertical = clamp((sample(edge + delta, center) - sample(edge - delta, center)) * sign, -82, 82);
    const horizontal = clamp((sample(center, edge + delta) - sample(center, edge - delta)) * sign, -82, 82);
    signed += vertical + horizontal;
    total += Math.abs(vertical) + Math.abs(horizontal);
    strong += Number(Math.abs(vertical) > 22) + Number(Math.abs(horizontal) > 22);
    count += 2;
    groups[0] += Number(Math.abs(vertical) > 22);
    groups[1] += Number(Math.abs(horizontal) > 22);
    groups[2] += Number(boundary < 3 && Math.abs(vertical) > 22) + Number(boundary < 3 && Math.abs(horizontal) > 22);
    groups[3] += Number(boundary > 5 && Math.abs(vertical) > 22) + Number(boundary > 5 && Math.abs(horizontal) > 22);
  }
  const polarity = Math.sign(signed);
  let boundaryVotes = 0;
  for (let tile = 0; tile < 8; tile++) {
    const t = (tile + 0.5) / 8, delta = 0.022;
    const sign = (tile % 2 ? 1 : -1) * polarity;
    const edges = [
      (sample(delta, t) - sample(-delta, t)) * sign,
      (sample(t, delta) - sample(t, -delta)) * sign,
      (sample(1 - delta, t) - sample(1 + delta, t)) * -sign,
      (sample(t, 1 - delta) - sample(t, 1 + delta)) * -sign,
    ];
    boundaryVotes += edges.filter(edge => edge > 13).length;
  }
  const consistency = Math.abs(signed) / Math.max(1, total);
  const supporting = strong / count;
  const coverage = groups[0] > 20 && groups[1] > 20 && groups[2] > 9 && groups[3] > 9;
  return { value: Math.abs(signed) / count * (0.7 + consistency * 0.3) + boundaryVotes * 0.22,
    support: coverage ? consistency * supporting : 0, boundary: boundaryVotes };
}

/** Hough line families propose a lattice. Alternating edge polarity and board edges reject lookalikes. */
export function detectBoard(frame: Frame): Point[] | null {
  const families = axes(frame);
  const scale = Math.min(frame.width, frame.height);
  const bandsByAxis = new Map<Axis, Band[]>();
  const getBands = (axis: Axis) => {
    if (!bandsByAxis.has(axis)) bandsByAxis.set(axis, bands(axis, scale));
    return bandsByAxis.get(axis)!;
  };
  const guesses: Array<{ points: Point[]; score: ReturnType<typeof checkerScore> }> = [];
  for (const first of [...families].sort((a, b) => b.strength - a.strength).slice(0, 10)) {
    const perpendicular = families.filter(other => Math.abs(Math.cos(first.angle - other.angle)) < 0.27)
      .sort((a, b) => b.strength - a.strength).slice(0, 3);
    for (const second of perpendicular) for (const a of getBands(first)) for (const b of getBands(second)) {
      const points = quadrilateral(first, second, a, b, frame);
      const score = checkerScore(frame, points);
      if (score.value > 12) guesses.push({ points, score });
    }
  }
  const refined = guesses.sort((a, b) => b.score.value - a.score.value).slice(0, 12).map(guess => {
    let { points, score } = guess;
    for (const radius of [0.022, 0.011, 0.0055, 0.0025]) {
      for (let repeat = 0; repeat < 2; repeat++) for (let j = 0; j < 4; j++) {
        for (const axis of ['x', 'y'] as const) for (const shift of [-radius, radius]) {
          const candidate = points.map((p, k) => k === j ? { ...p, [axis]: p[axis] + shift } : p);
          const next = checkerScore(frame, candidate);
          if (next.value > score.value) { points = candidate; score = next; }
        }
      }
    }
    return { points, score };
  }).sort((a, b) => b.score.value - a.score.value);
  const best = refined.find(guess => guess.score.support > 0.42 && guess.score.boundary >= 7 && guess.score.value > 25);
  return best?.points ?? null;
}

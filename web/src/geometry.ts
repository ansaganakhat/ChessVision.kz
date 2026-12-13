export type Point = { x: number; y: number };
export type Orientation = 0 | 90 | 180 | 270;
export type Frame = { data: Uint8ClampedArray; width: number; height: number };
export const UNIT: Point[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
export const BOARD_SIZE = 640;

const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

export function validCorners(points: Point[]) {
  if (points.length !== 4 || points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y) ||
    p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)) return false;
  const bends = points.map((p, i) => cross(p, points[(i + 1) % 4], points[(i + 2) % 4]));
  const area = Math.abs(points.reduce((sum, p, i) => {
    const q = points[(i + 1) % 4];
    return sum + p.x * q.y - p.y * q.x;
  }, 0)) / 2;
  return area >= 0.035 && (bends.every(n => n > 0.012) || bends.every(n => n < -0.012)) &&
    points.every((p, i) => Math.hypot(p.x - points[(i + 1) % 4].x, p.y - points[(i + 1) % 4].y) > 0.09);
}

export function oriented(points: Point[], degrees: Orientation) {
  const shift = degrees / 90;
  return [...points.slice(shift), ...points.slice(0, shift)];
}

export function homography(from: Point[], to: Point[]) {
  const rows = from.flatMap(({ x, y }, i) => {
    const { x: u, y: v } = to[i];
    return [[x, y, 1, 0, 0, 0, -x * u, -y * u, u], [0, 0, 0, x, y, 1, -x * v, -y * v, v]];
  });
  for (let i = 0; i < 8; i++) {
    let pivot = i;
    for (let j = i + 1; j < 8; j++) if (Math.abs(rows[j][i]) > Math.abs(rows[pivot][i])) pivot = j;
    [rows[i], rows[pivot]] = [rows[pivot], rows[i]];
    const divisor = rows[i][i];
    if (Math.abs(divisor) < 1e-8) throw new Error('Degenerate homography');
    rows[i] = rows[i].map(value => value / divisor);
    for (let j = 0; j < 8; j++) {
      if (j === i) continue;
      const scale = rows[j][i];
      rows[j] = rows[j].map((value, k) => value - scale * rows[i][k]);
    }
  }
  return [...rows.map(row => row[8]), 1];
}

export function project(matrix: number[], x: number, y: number): Point {
  const [a, b, c, d, e, f, g, h, i] = matrix;
  const denominator = g * x + h * y + i;
  return { x: (a * x + b * y + c) / denominator, y: (d * x + e * y + f) / denominator };
}

export function squareAt(index: number) {
  return 'abcdefgh'[index % 8] + (8 - Math.floor(index / 8));
}

export function warpMap(matrix: number[], width: number, height: number, size = BOARD_SIZE) {
  const map = new Uint32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const point = project(matrix, (x + 0.5) / size, (y + 0.5) / size);
    const sx = Math.max(0, Math.min(width - 1, Math.floor(point.x * width)));
    const sy = Math.max(0, Math.min(height - 1, Math.floor(point.y * height)));
    map[y * size + x] = (sy * width + sx) * 4;
  }
  return map;
}

export function warp(data: Uint8ClampedArray, map: Uint32Array, target = new Uint8ClampedArray(map.length * 4)) {
  const source = new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4);
  const output = new Uint32Array(target.buffer, target.byteOffset, target.byteLength / 4);
  for (let i = 0; i < map.length; i++) output[i] = source[map[i] >>> 2];
  return target;
}

export function squareRegions(points: Point[], rotation: Orientation) {
  const map = homography(UNIT, oriented(points, rotation));
  return Array.from({ length: 64 }, (_, index) =>
    UNIT.map(({ x, y }) => project(map, (index % 8 + x) / 8, (Math.floor(index / 8) + y) / 8)));
}

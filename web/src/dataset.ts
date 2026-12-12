import { Chess } from 'chess.js';
import { strToU8, zip } from 'fflate';
import type { Descriptor, VisionModel } from './vision';
import { classify, descriptorForeground } from './vision';
import { positionPattern } from './move-tracker';

const pieceTypes = ['p', 'n', 'b', 'r', 'q', 'k'] as const;
const pieceNames = ['pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];
export const classNames = ['white', 'black'].flatMap(color => pieceNames.map(piece => color + '_' + piece));
export const splits = ['train', 'val', 'test'] as const;
export type Split = typeof splits[number];
export type Box = { label: number; x: number; y: number; width: number; height: number };
export type DatasetSample = { id: string; fen: string; date: string; image: Blob; boxes: Box[]; split: Split };

export function autoAnnotate(descriptor: Descriptor, model: VisionModel, fen: string): Box[] | null {
  const game = new Chess(fen);
  const pieces = game.board().flat();
  const pattern = positionPattern(game.fen());
  const { observation } = classify(descriptor, model, undefined, 0);
  if (observation.occluded || observation.shifted || observation.squares.some((square, i) => square.state !== pattern[i])) return null;
  const masks = descriptorForeground(descriptor, model);
  const boxes: Box[] = [];
  for (let tile = 0; tile < 64; tile++) {
    const piece = pieces[tile];
    if (!piece) continue;
    const mask = masks[tile];
    let best: number[] = [];
    for (let sample = 0; sample < mask.length; sample++) {
      if (!mask[sample]) continue;
      const queue = [sample];
      mask[sample] = 0;
      for (let i = 0; i < queue.length; i++) {
        const p = queue[i];
        const adjacent = [p >= 10 ? p - 10 : -1, p < 90 ? p + 10 : -1,
          p % 10 ? p - 1 : -1, p % 10 < 9 ? p + 1 : -1];
        for (const q of adjacent) if (q >= 0 && mask[q]) { mask[q] = 0; queue.push(q); }
      }
      if (queue.length > best.length && queue.some(p => p % 10 >= 2 && p % 10 <= 7 && p >= 20 && p < 80)) best = queue;
    }
    if (best.length < 6) return null;
    const pointsX = best.map(p => p % 10), pointsY = best.map(p => Math.floor(p / 10));
    const left = Math.max(0, 10 + Math.min(...pointsX) * 6.55 - 6);
    const right = Math.min(80, 10 + Math.max(...pointsX) * 6.55 + 6);
    const top = Math.max(0, 10 + Math.min(...pointsY) * 6.55 - 6);
    const bottom = Math.min(80, 10 + Math.max(...pointsY) * 6.55 + 6);
    boxes.push({
      label: pieceTypes.indexOf(piece.type) + (piece.color === 'b' ? 6 : 0),
      x: ((tile % 8) * 80 + (left + right) / 2) / 640,
      y: (Math.floor(tile / 8) * 80 + (top + bottom) / 2) / 640,
      width: (right - left) / 640, height: (bottom - top) / 640,
    });
  }
  return boxes;
}

export function yoloLabels(boxes: Box[]) {
  return boxes.map(({ label, x, y, width, height }) =>
    label + ' ' + [x, y, width, height].map(value => value.toFixed(6)).join(' ')).join('\n') + '\n';
}

export async function exportDataset(samples: DatasetSample[]) {
  const contents: Record<string, Uint8Array> = {};
  const included = splits.filter(split => samples.some(sample => sample.split === split));
  const yaml = ['path: .', 'train: images/train', 'val: images/val',
    ...(included.includes('test') ? ['test: images/test'] : []), 'names:',
    ...classNames.map((name, i) => '  ' + i + ': ' + name)].join('\n') + '\n';
  contents['data.yaml'] = strToU8(yaml);
  contents['manifest.json'] = strToU8(JSON.stringify(samples.map(({ id, fen, date, split, boxes }) =>
    ({ id, fen, date, split, boxes: boxes.length })), null, 2));
  for (const split of ['train', 'val']) {
    contents['images/' + split + '/.gitkeep'] = new Uint8Array();
    contents['labels/' + split + '/.gitkeep'] = new Uint8Array();
  }
  for (const { id, image, split, boxes } of samples) {
    contents['images/' + split + '/' + id + '.jpg'] = new Uint8Array(await image.arrayBuffer());
    contents['labels/' + split + '/' + id + '.txt'] = strToU8(yoloLabels(boxes));
  }
  const archive = await new Promise<Uint8Array>((resolve, reject) => {
    zip(contents, { level: 0 }, (error, bytes) => error ? reject(error) : resolve(bytes));
  });
  return new Blob([archive as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
}

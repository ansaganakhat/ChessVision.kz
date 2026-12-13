import { autoAnnotate, type Box } from './dataset';
import { detectBoard } from './auto-board';
import { BOARD_SIZE, homography, UNIT, warp, warpMap, type Point } from './geometry';
import { average, calibrate, classify, describe, scanMovement, looksEmpty, type Descriptor, type Observation, type VisionModel, type SquareState } from './vision';
import { positionPattern } from './move-tracker';
import { DEFAULT_POSITION } from 'chess.js';

export type Scan = 'auto' | 'empty' | 'start' | 'verify' | 'dataset';
export type WorkerInput =
  | { type: 'configure'; generation: number; corners: Point[] | null; model: VisionModel | null; preview: boolean }
  | { type: 'scan'; scan: Scan; id: number; expected?: SquareState[]; fen?: string }
  | { type: 'frame'; generation: number; data?: Uint8ClampedArray; frame?: VideoFrame; width: number; height: number; stamp: number };
export type ScanResult = { type: 'scan'; scan: Scan; id: number; ok: boolean; corners?: Point[]; model?: VisionModel; sample?: { boxes: Box[]; rgba: Uint8ClampedArray }; error?: 'stable' | 'geometry' | 'position' };
export type WorkerOutput = ScanResult |
  { type: 'frame'; generation: number; duration: number; readback: number; vision: number; processed: boolean; fallback?: boolean; observation?: Observation; preview?: Uint8ClampedArray };

let configuration: Extract<WorkerInput, { type: 'configure' }> | undefined;
let map: Uint32Array | undefined;
let mapSize = '';
let reference: Descriptor | undefined;
let previous: Float32Array | undefined;
let scan: { scan: Scan; id: number; expected?: SquareState[]; fen?: string; start?: number; first?: number; frames: Descriptor[] } | undefined;
let lastPreview = -Infinity;
let raster: OffscreenCanvas | undefined;
let context: OffscreenCanvasRenderingContext2D | null = null;
const board = new Uint8ClampedArray(BOARD_SIZE * BOARD_SIZE * 4);

function finish(ok: boolean, fields: Partial<ScanResult> = {}) {
  if (!scan) return;
  postMessage({ type: 'scan', scan: scan.scan, id: scan.id, ok, ...fields } satisfies ScanResult,
    fields.sample ? { transfer: [fields.sample.rgba.buffer] } : undefined);
  scan = undefined;
}

self.onmessage = ({ data }: MessageEvent<WorkerInput>) => {
  if (data.type === 'configure') {
    if (configuration?.generation !== data.generation) {
      map = undefined;
      previous = undefined;
      scan = undefined;
      lastPreview = -Infinity;
      reference = data.model?.reference;
    }
    configuration = data;
    return;
  }
  if (data.type === 'scan') {
    scan = { id: data.id, scan: data.scan, expected: data.expected, fen: data.fen, frames: [] };
    return;
  }
  const start = performance.now();
  const result: Extract<WorkerOutput, { type: 'frame' }> = { type: 'frame', generation: data.generation, duration: 0, readback: 0, vision: 0, processed: false };
  try {
    if (!configuration || data.generation !== configuration.generation || !configuration.corners && scan?.scan !== 'auto') return;
    if (!scan && !configuration.model && (!configuration.preview || data.stamp - lastPreview <= 175)) return;
    let pixels = data.data;
    if (data.frame) {
      try {
        if (!raster || raster.width !== data.width || raster.height !== data.height) {
          raster = new OffscreenCanvas(data.width, data.height);
          context = raster.getContext('2d', { willReadFrequently: true });
        }
        if (!context) throw Error('Could not initialize the worker canvas');
        context.drawImage(data.frame, 0, 0, data.width, data.height);
        pixels = context.getImageData(0, 0, data.width, data.height).data;
        result.readback = performance.now() - start;
      } catch {
        result.fallback = true;
        return;
      }
    }
    if (!pixels) return;
    result.processed = true;
    if (scan?.scan === 'auto') {
      const corners = detectBoard({ data: pixels, width: data.width, height: data.height });
      finish(!!corners, corners ? { corners } : { error: 'geometry' });
    }
    if (!configuration.corners) return;
    const size = data.width + 'x' + data.height;
    if (!map || mapSize !== size) {
      map = warpMap(homography(UNIT, configuration.corners), data.width, data.height);
      mapSize = size;
    }
    if (configuration.preview && data.stamp - lastPreview > 175) {
      warp(pixels, map, board);
      result.preview = board.slice();
      lastPreview = data.stamp;
    }
    if (!scan && !configuration.model) return;
    const descriptor = describe(pixels, map);
    if (scan) {
      scan.start ??= data.stamp;
      scan.first ??= data.stamp;
      if (scan.frames.length && scanMovement(descriptor, scan.frames.at(-1)!)) {
        scan.frames = [];
        scan.first = data.stamp;
      }
      if (data.stamp - scan.start > 7500) finish(false, { error: 'stable' });
      if (scan && scan.frames.length < 16) scan.frames.push(descriptor);
      if (scan && scan.frames.length >= 8 && data.stamp - scan.first! >= 370) {
        const capture = average(scan.frames);
        if (scan.scan === 'empty') {
          if (looksEmpty(capture)) { reference = capture; finish(true); }
          else finish(false, { error: 'position' });
        } else if (scan.scan === 'dataset') {
          const boxes = configuration.model && scan.fen ? autoAnnotate(capture, configuration.model, scan.fen) : null;
          if (boxes) warp(pixels, map, board);
          finish(!!boxes, boxes ? { sample: { boxes, rgba: board.slice() } } : { error: 'position' });
        } else if (scan.scan === 'verify') {
          const current = configuration.model;
          const pattern = scan.expected ?? positionPattern(DEFAULT_POSITION);
          const starting = current && classify(capture, current, undefined, data.stamp).observation;
          const ok = !!starting && !starting.shifted && !starting.occluded && starting.squares.every((s, i) => s.state === pattern[i]);

          finish(ok, ok ? {} : { error: 'position' });
        } else if (reference) {
          const model = calibrate(reference, capture, positionPattern(DEFAULT_POSITION));
          finish(!!model, model ? { model } : { error: 'position' });
        } else finish(false, { error: 'position' });
      }
    }
    if (configuration.model) {
      const classified = classify(descriptor, configuration.model, previous, data.stamp);
      result.observation = classified.observation;
      previous = classified.samples;
    }
  } finally {
    data.frame?.close();
    result.duration = performance.now() - start;
    if (result.processed) result.vision = Math.max(0, result.duration - result.readback);
    postMessage(result, result.preview ? { transfer: [result.preview.buffer] } : undefined);
  }
};

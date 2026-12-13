import { useCallback, useEffect, useRef, useState } from 'react';
import { BOARD_SIZE, type Point } from './geometry';
import type { Observation, SquareState, VisionModel } from './vision';
import type { Scan, ScanResult, WorkerInput, WorkerOutput } from './vision.worker';

const emptyStats = { capture: 0, processing: 0, latency: 0, acquisition: 0, dropped: 0, memory: 0 };
export function useVision(video: React.RefObject<HTMLVideoElement>, active: boolean, corners: Point[] | null,
  model: VisionModel | null, showPreview: boolean, onReading: (reading: Observation) => void) {
  const worker = useRef<Worker | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const callback = useRef(onReading);
  const sequence = useRef(0);
  const scanId = useRef(0);
  const pending = useRef<{ id: number; callback: (value: ScanResult) => void } | null>(null);
  const [stats, setStats] = useState(emptyStats);
  const [workerError, setWorkerError] = useState(false);
  callback.current = onReading;

  useEffect(() => {
    if (!active || !video.current) return;
    const source = video.current;
    const capture = document.createElement('canvas');
    const ctx = capture.getContext('2d', { willReadFrequently: true });
    if (!ctx) { setWorkerError(true); return; }
    const instance = new Worker(new URL('./vision.worker.ts', import.meta.url), { type: 'module' });
    worker.current = instance;
    let running = true, busy = false, frameId = 0, observed = 0, framesIn = 0, framesOut = 0;
    let lastVideoStamp = -1, lastSubmitted = -Infinity, lastPresented = 0, lastReport = performance.now();
    let dropped = 0, latency = 0, acquisition = 0, timedFrames = 0;
    setStats(emptyStats);
    setWorkerError(false);

    instance.onmessage = ({ data }: MessageEvent<WorkerOutput>) => {
      if (!running) return;
      if (data.type === 'scan') {
        if (pending.current?.id === data.id) {
          const done = pending.current.callback;
          pending.current = null;
          done(data);
        }
        return;
      }
      busy = false;
      if (data.generation !== sequence.current) return;
      framesOut++;
      latency += data.duration;

      if (data.preview) {
        canvas.current?.getContext('2d')?.putImageData(new ImageData(data.preview as Uint8ClampedArray<ArrayBuffer>, BOARD_SIZE, BOARD_SIZE), 0, 0);
      }
      if (data.observation) callback.current(data.observation);
    };
    instance.onerror = () => {
      setWorkerError(true);
      busy = false;
      pending.current = null;
      running = false;
    };
    const native = typeof source.requestVideoFrameCallback === 'function';
    const tick = (now: number, metadata?: VideoFrameCallbackMetadata) => {
      if (!running) return;
      frameId = native ? source.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
      const media = metadata?.mediaTime ?? source.currentTime;
      if (source.readyState < 2 || source.paused || media === lastVideoStamp) return;
      lastVideoStamp = media;
      observed++;
      const total = metadata?.presentedFrames ?? observed;
      const arrivals = lastPresented ? Math.max(1, total - lastPresented) : 1;
      lastPresented = total;
      framesIn += arrivals;
      if (metadata?.captureTime !== undefined) {
        acquisition += Math.max(0, now - metadata.captureTime);
        timedFrames++;
      }
      dropped += arrivals - 1;
      if (now - lastReport >= 700) {
        const elapsed = (now - lastReport) / 1000;
        const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
        setStats({ capture: framesIn / elapsed, processing: framesOut / elapsed,
          latency: framesOut ? latency / framesOut : 0, acquisition: timedFrames ? acquisition / timedFrames : 0, dropped, memory: memory?.usedJSHeapSize ?? 0 });
        lastReport = now;
        framesIn = 0;
        framesOut = 0;
        latency = 0;
        acquisition = 0;
        timedFrames = 0;
      }
      if (busy || now - lastSubmitted < 30.5) { dropped++; return; }
      const width = Math.min(960, source.videoWidth);
      const height = Math.round(width * source.videoHeight / source.videoWidth);
      if (!width || !height) return;
      const info = { type: 'frame', generation: sequence.current, width, height, stamp: now } as const;
      busy = true;
      lastSubmitted = now;
      if (typeof VideoFrame === 'function' && typeof OffscreenCanvas === 'function') {
        let frame: VideoFrame | undefined;
        try {
          frame = new VideoFrame(source, { timestamp: Math.round(media * 1_000_000) });
          instance.postMessage({ ...info, frame } satisfies WorkerInput, [frame]);
          return;
        } catch { frame?.close(); }
      }
      if (capture.width !== width || capture.height !== height) { capture.width = width; capture.height = height; }
      ctx.drawImage(source, 0, 0, width, height);
      const { data } = ctx.getImageData(0, 0, width, height);
      instance.postMessage({ ...info, data } satisfies WorkerInput, [data.buffer]);
    };
    frameId = native ? source.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
    return () => {
      running = false;
      if (native) source.cancelVideoFrameCallback(frameId);
      else cancelAnimationFrame(frameId);
      instance.terminate();
      worker.current = null;
      pending.current = null;
    };
  }, [active, video]);

  useEffect(() => {
    sequence.current += 1;
    pending.current = null;
    worker.current?.postMessage({ type: 'configure', generation: sequence.current, corners, model,
      preview: showPreview } satisfies WorkerInput);
  }, [active, corners, model, showPreview]);

  const scan = useCallback((kind: Scan, done: (result: ScanResult) => void, expected?: SquareState[], fen?: string) => {
    if (!worker.current) return false;
    const id = ++scanId.current;
    pending.current = { id, callback: done };
    worker.current.postMessage({ type: 'scan', scan: kind, id, expected, fen } satisfies WorkerInput);
    return true;
  }, []);
  return { stats: active ? stats : emptyStats, workerError: active && workerError, scan, canvas };
}

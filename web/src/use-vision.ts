import { useCallback, useEffect, useRef, useState } from 'react';
import { BOARD_SIZE, type Point } from './geometry';
import type { SquareState, VisionModel } from './vision';
import type { TrackerUpdate } from './move-tracker';
import type { Scan, ScanResult, WorkerInput, WorkerOutput } from './vision.worker';

const emptyStats = { capture: 0, processing: 0, latency: 0, acquisition: 0, dropped: 0,
  presentationGaps: 0, backpressure: 0, transferFailures: 0, readback: 0, vision: 0,
  occupancyConfidence: null as number | null, refreshed: null as number | null, uncertain: null as number | null,
  transport: null as 'videoFrame' | 'imageData' | null, memory: 0 };
const probeSize = 8;
const medianTail = (samples: number[]) => [...samples.slice(2)].sort((a, b) => a - b)[Math.floor((samples.length - 2) / 2)];

export function useVision(video: React.RefObject<HTMLVideoElement>, active: boolean, corners: Point[] | null,
  model: VisionModel | null, showPreview: boolean, onReading: (stamp: number, update: TrackerUpdate) => void) {
  const worker = useRef<Worker | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const callback = useRef(onReading);
  const sequence = useRef(0);
  const trackingVersion = useRef(0);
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
    let lastVideoStamp = -1, lastPresented = 0, lastReport = performance.now();
    let presentationGaps = 0, backpressure = 0, transferFailures = 0, latency = 0, acquisition = 0, timedFrames = 0;
    let readback = 0, vision = 0, localReadback = 0, submittedAt = 0;
    let occupancyConfidence: number | null = null, uncertain: number | null = null, refreshed: number | null = null;
    let transport: typeof emptyStats.transport = null;
    let transferable = typeof VideoFrame === 'function' && typeof OffscreenCanvas === 'function';
    let useTransfer = transferable;
    let selected = !transferable;
    const probes = { videoFrame: [] as number[], imageData: [] as number[], mainReadback: [] as number[] };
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
      if (data.fallback) {
        transferFailures++;
        transferable = false;
        useTransfer = false;
        selected = true;
        return;
      }
      if (!selected && data.evidence && !data.evidence.occluded && !data.evidence.shifted && !pending.current && transport) {
        probes[transport].push(performance.now() - submittedAt);
        if (transport === 'videoFrame' && probes.videoFrame.length === probeSize) useTransfer = false;
        if (transport === 'imageData') {
          probes.mainReadback.push(localReadback);
          if (probes.mainReadback.filter(ms => ms > 30).length >= 2) {
            useTransfer = true;
            selected = true;
          } else if (probes.imageData.length === probeSize) {
            useTransfer = !(medianTail(probes.mainReadback) <= 24 &&
              medianTail(probes.imageData) < medianTail(probes.videoFrame) * 0.85);
            selected = true;
          }
        }
      }
      if (data.processed) {
        framesOut++;
        latency += data.duration;
        readback += data.readback + localReadback;
        vision += data.vision;
      }

      if (data.preview) {
        canvas.current?.getContext('2d')?.putImageData(new ImageData(data.preview as Uint8ClampedArray<ArrayBuffer>, BOARD_SIZE, BOARD_SIZE), 0, 0);
      }
      if (data.evidence) {
        const { stamp, occluded, shifted } = data.evidence;
        uncertain = occluded || shifted ? null : data.evidence.uncertain;
        occupancyConfidence = occluded || shifted ? null : data.evidence.confidence;
        refreshed = data.evidence.refreshed;
        if (data.tracking?.version === trackingVersion.current) callback.current(stamp, data.tracking.update);
      }
    };
    instance.onerror = () => {
      setWorkerError(true);
      busy = false;
      pending.current = null;
      running = false;
    };
    const native = typeof source.requestVideoFrameCallback === 'function';
    const statsTimer = window.setInterval(() => {
      const now = performance.now();
      if (framesOut === 0) { occupancyConfidence = null; uncertain = null; refreshed = null; }
      const elapsed = (now - lastReport) / 1000;
      const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
      setStats({ capture: framesIn / elapsed, processing: framesOut / elapsed,
        latency: framesOut ? latency / framesOut : 0, acquisition: timedFrames ? acquisition / timedFrames : 0,
        dropped: presentationGaps + backpressure + transferFailures, presentationGaps, backpressure, transferFailures, transport,
        readback: framesOut ? readback / framesOut : 0, vision: framesOut ? vision / framesOut : 0,
        occupancyConfidence, uncertain, refreshed, memory: memory?.usedJSHeapSize ?? 0 });
      lastReport = now;
      framesIn = 0;
      framesOut = 0;
      latency = 0;
      readback = 0;
      vision = 0;
      acquisition = 0;
      timedFrames = 0;
    }, 700);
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
        acquisition += Math.max(0, performance.now() - metadata.captureTime);
        timedFrames++;
      }
      presentationGaps += arrivals - 1;
      if (busy) { backpressure++; return; }
      const width = Math.min(960, source.videoWidth);
      const height = Math.round(width * source.videoHeight / source.videoWidth);
      if (!width || !height) return;
      const info = { type: 'frame', generation: sequence.current, width, height, stamp: now } as const;
      busy = true;
      localReadback = 0;
      submittedAt = performance.now();
      if (source.videoWidth * source.videoHeight > 1920 * 1080) {
        useTransfer = transferable;
        selected = true;
      }
      if (useTransfer) {
        let frame: VideoFrame | undefined;
        try {
          frame = new VideoFrame(source, { timestamp: Math.round(media * 1_000_000) });
          transport = 'videoFrame';
          instance.postMessage({ ...info, frame } satisfies WorkerInput, [frame]);
          return;
        } catch { frame?.close(); transferable = false; useTransfer = false; selected = true; }
      }
      if (capture.width !== width || capture.height !== height) { capture.width = width; capture.height = height; }
      const readbackStarted = performance.now();
      try {
        ctx.drawImage(source, 0, 0, width, height);
        const { data } = ctx.getImageData(0, 0, width, height);
        localReadback = performance.now() - readbackStarted;
        transport = 'imageData';
        instance.postMessage({ ...info, data } satisfies WorkerInput, [data.buffer]);
      } catch {
        transferFailures++;
        busy = false;
      }
    };
    frameId = native ? source.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
    return () => {
      running = false;
      if (native) source.cancelVideoFrameCallback(frameId);
      else cancelAnimationFrame(frameId);
      window.clearInterval(statsTimer);
      instance.terminate();
      worker.current = null;
      pending.current = null;
    };
  }, [active, video]);

  useEffect(() => {
    sequence.current += 1;
    pending.current = null;
    setStats(previous => ({ ...previous, occupancyConfidence: null, uncertain: null, refreshed: null }));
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
  const track = useCallback((pgn: string | null) => {
    const version = ++trackingVersion.current;
    worker.current?.postMessage({ type: 'track', version, pgn } satisfies WorkerInput);
  }, []);

  const commitMoves = useCallback((moves: string[]) => {
    worker.current?.postMessage({ type: 'commit', version: trackingVersion.current, moves } satisfies WorkerInput);
  }, []);

  return { stats: active ? stats : emptyStats, workerError: active && workerError, scan, canvas, track, commitMoves };
}

import { useCallback, useEffect, useRef, useState } from 'react';

export const resolutions = [[2560, 1440], [1920, 1080], [1280, 720], [2592, 1944], [2048, 1536], [1280, 960]] as const;
export type CameraPreference = { deviceId: string; size: number; fps: number };
export type CameraIssue = 'unsupported' | 'denied' | 'missing' | 'busy' | 'lost' | 'failed';
type Controls = MediaTrackCapabilities & Record<string, unknown>;
const defaults: CameraPreference = { deviceId: '', size: 5, fps: 30 };

function restore(): CameraPreference {
  try {
    const saved = JSON.parse(localStorage.getItem('cv.camera') ?? 'null');
    if (saved && typeof saved.deviceId === 'string' && resolutions[saved.size] && [30, 60].includes(saved.fps)) return saved;
  } catch { /* use defaults if browser storage is unavailable */ }
  return defaults;
}

export function stopStream(stream: MediaStream | null) {
  stream?.getTracks().forEach(track => track.stop());
}

export function cameraIssue(error: unknown): CameraIssue {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'missing';
  if (name === 'NotReadableError' || name === 'AbortError') return 'busy';
  return 'failed';
}

export async function openCamera(api: MediaDevices, preference: CameraPreference) {
  const selectedDevice = preference.deviceId ? { deviceId: { exact: preference.deviceId } } : {};
  const choices = preference.size === 5 ? [resolutions[5], resolutions[4], resolutions[3]]
    : resolutions.slice(preference.size, preference.size < 3 ? 3 : resolutions.length);
  for (const [width, height] of choices) {
    try {
      return await api.getUserMedia({
        audio: false,
        video: { ...selectedDevice, width: { exact: width }, height: { exact: height }, frameRate: { ideal: preference.fps } },
      });
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'OverconstrainedError') throw error;
    }
  }
  return api.getUserMedia({ audio: false, video: { ...selectedDevice, frameRate: { ideal: preference.fps } } });
}

export function useCamera(video: React.RefObject<HTMLVideoElement>) {
  const [preference, setPreference] = useState(restore);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [settings, setSettings] = useState<MediaTrackSettings | null>(null);
  const [capabilities, setCapabilities] = useState<Controls | null>(null);
  const [issue, setIssue] = useState<CameraIssue | null>(null);
  const [controlFailed, setControlFailed] = useState(false);
  const [opening, setOpening] = useState(false);
  const stream = useRef<MediaStream | null>(null);
  const generation = useRef(0);
  const pending = useRef(Promise.resolve());
  const api = navigator.mediaDevices;

  const stop = useCallback(() => {
    generation.current += 1;
    stopStream(stream.current);
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    setSettings(null);
    setCapabilities(null);
    setOpening(false);
    setControlFailed(false);
  }, [video]);

  const refresh = useCallback(async () => {
    if (!api?.enumerateDevices) return;
    try {
      const next = (await api.enumerateDevices()).filter(device => device.kind === 'videoinput');
      setDevices(next);
      const deviceId = stream.current?.getVideoTracks()[0]?.getSettings().deviceId;
      if (deviceId && !next.some(device => device.deviceId === deviceId)) {
        stop();
        setIssue('lost');
      }
    } catch { /* permission can hide the device list */ }
  }, [api, stop]);

  useEffect(() => {
    void refresh();
    api?.addEventListener('devicechange', refresh);
    const currentVideo = video.current;
    return () => {
      api?.removeEventListener('devicechange', refresh);
      generation.current += 1;
      stopStream(stream.current);
      stream.current = null;
      if (currentVideo) currentVideo.srcObject = null;
    };
  }, [api, refresh, video]);

  const start = useCallback((selected: CameraPreference = preference) => {
    stop();
    setIssue(null);
    if (!api?.getUserMedia) {
      setIssue('unsupported');
      return Promise.resolve();
    }
    const request = generation.current;
    setOpening(true);
    const task = pending.current.then(async () => {
      if (generation.current !== request) return;
      let media: MediaStream | null = null;
      try {
        media = await openCamera(api, selected);
        if (generation.current !== request) {
          stopStream(media);
          return;
        }
        const track = media.getVideoTracks()[0];
        if (!video.current || !track) throw new Error('Missing video track');
        stream.current = media;
        video.current.srcObject = media;
        await video.current.play();
        if (generation.current !== request) return;
        const actual = track.getSettings();
        const choice = { ...selected, deviceId: actual.deviceId || selected.deviceId };
        setPreference(choice);
        try { localStorage.setItem('cv.camera', JSON.stringify(choice)); } catch { /* retain in memory */ }
        setSettings(actual);
        setCapabilities(track.getCapabilities?.() as Controls ?? null);
        track.addEventListener('ended', () => {
          if (generation.current === request) {
            stop();
            setIssue('lost');
            void refresh();
          }
        }, { once: true });
        void refresh();
      } catch (error) {
        stopStream(media);
        if (generation.current === request) {
          stop();
          setIssue(cameraIssue(error));
          void refresh();
        }
      } finally {
        if (generation.current === request) setOpening(false);
      }
    });
    pending.current = task;
    return task;
  }, [api, preference, refresh, stop, video]);

  async function control(key: string, value: string | number) {
    const track = stream.current?.getVideoTracks()[0];
    if (!track || !capabilities || !(key in capabilities)) return;
    try {
      await track.applyConstraints({ advanced: [{ [key]: value }] });
      if (stream.current?.getVideoTracks()[0] !== track) return;
      const actual = track.getSettings() as MediaTrackSettings & Record<string, unknown>;
      setSettings(actual);
      setControlFailed(actual[key] !== undefined && (typeof value === 'number'
        ? Math.abs(Number(actual[key]) - value) > 0.01
        : actual[key] !== value));
    } catch { setControlFailed(true); }
  }

  return { preference, setPreference, devices, settings, capabilities, issue, opening, controlFailed, start, stop, control };
}

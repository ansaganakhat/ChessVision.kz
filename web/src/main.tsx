import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Chess, DEFAULT_POSITION, type Color, type Move, type Square } from 'chess.js';
import { Chessboard } from 'react-chessboard';
import { Camera, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Database, Download, History, Maximize, RotateCcw } from 'lucide-react';
import { CameraPanel } from './camera-panel';
import { useCamera } from './camera';
import { confirmPhysicalTurn, correctClock, makeClock, pauseClock, presets, pressClock, resumeClock, snapshot, type Clock } from './clock';
import { oriented, squareAt, validCorners, type Orientation, type Point } from './geometry';
import { readLocale, translator, type Key, type Locale } from './i18n';
import { positionPattern, type TrackingState } from './move-tracker';
import { ReviewPanel } from './review-panel';
import { DatasetStudio } from './dataset-studio';
import { GameLibrary } from './game-library';
import { calibrationKey, download, loadCalibration, newSession, parsePgn, restoreActive, resultOf, saveActive, saveCalibration,
  saveGame, type GameMode, type SavedCalibration, type Session } from './storage';
import { useVision } from './use-vision';
import type { VisionModel } from './vision';
import type { Scan } from './vision.worker';
import { ClockFace, Dialog } from './widgets';
import './style.css';

const squares = Array.from({ length: 64 }, (_, n) => squareAt(n) as Square);
const promos = ['q', 'r', 'b', 'n'] as const;
type Choice = typeof promos[number];
type InputMove = { from: string; to: string; promotion?: string };
type Modal = 'newGame' | 'endGame' | 'history' | 'timeControl' | 'correction' | 'corrections' | 'datasetStudio' | null;
const samples = [
  ['Italian Game', 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O Re1 a6 Bb3 Ba7 h3 h6 Nbd2 Re8'],
  ['Queen’s Gambit', 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6'],
  ['Sicilian Defense', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5'],
];
const moveKey = (choices: Move[][]) => choices.map(s => s.map(m => m.lan).join(' ')).join('|');

function sampleGame(index: number) {
  const game = new Chess();
  for (const san of samples[index][1].split(' ')) game.move(san);
  game.setHeader('Event', samples[index][0]);
  return newSession('demo', game, true);
}

function timeoutResult(game: Chess, flagged: Color) {
  const otherHasMaterial = game.board().flat().some(piece => piece && piece.color !== flagged && piece.type !== 'k');
  return otherHasMaterial ? flagged === 'w' ? '0-1' : '1-0' : '1/2-1/2';
}

function gameStatus(game: Chess, session: Session): Key {
  if (session.clock.flagged) return 'timeout';
  if (game.isCheckmate()) return 'mate';
  if (game.isStalemate()) return 'stalemate';
  if (game.isThreefoldRepetition()) return 'repetition';
  if (game.isDrawByFiftyMoves()) return 'fifty';
  if (game.isInsufficientMaterial()) return 'material';
  if (session.finished) return 'finished';
  if (game.isCheck()) return 'check';
  return game.turn() === 'w' ? 'whiteTurn' : 'blackTurn';
}

function App() {
  const [locale, setLocale] = useState<Locale>(readLocale);
  const t = useMemo(() => translator(locale), [locale]);
  const [session, setSession] = useState(restoreActive);
  const current = useRef(session);
  const [mode, setMode] = useState<GameMode>(session.mode);
  const [panel, setPanel] = useState<'moves' | 'analysis' | 'diagnostics'>('moves');
  const [modal, setModal] = useState<Modal>(null);
  const [ply, setPly] = useState<number | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [view, setView] = useState<'normal' | 'spectator' | 'projector'>('normal');
  const [error, setError] = useState<Key | null>(null);
  const [phase, setPhase] = useState(0);
  const [points, setPoints] = useState<Point[]>([]);
  const [rotation, setRotation] = useState<Orientation>(0);
  const [model, setModel] = useState<VisionModel | null>(null);
  const [saved, setSaved] = useState<SavedCalibration | undefined>();
  const [tracking, setTracking] = useState(false);
  const [trackStatus, setTrackStatus] = useState<TrackingState>('IDLE');
  const [reading, setReading] = useState(false);
  const [scanError, setScanError] = useState<Key | null>(null);
  const [confirmation, setConfirmation] = useState(0);
  const [motionConfirmation, setMotionConfirmation] = useState<number | null>(null);
  const candidateTiming = useRef<{ evidenceStamps?: Array<number | undefined>; motionAt?: number; availableAt?: number }>({});
  const [candidates, setCandidates] = useState<Move[][]>([]);
  const latestCandidates = useRef<Move[][]>([]);
  const [candidateReady, setCandidateReady] = useState(false);
  const [promotion, setPromotion] = useState<InputMove | null>(null);
  const [selected, setSelected] = useState<Square | null>(null);
  const [legacyAddress, setLegacyAddress] = useState((import.meta.env.VITE_CHESSVISION_WS as string || '').trim());
  const [gateway, setGateway] = useState('');
  const [legacyStatus, setLegacyStatus] = useState<Key | null>(null);
  const [sample, setSample] = useState(0);
  const [preset, setPreset] = useState<keyof typeof presets | 'custom'>('Blitz');
  const [minutes, setMinutes] = useState(session.clock.base / 60_000);
  const [increment, setIncrement] = useState(session.clock.increment / 1000);
  const video = useRef<HTMLVideoElement>(null);
  const camera = useCamera(video);
  const settings = camera.settings;
  const cameraKey = settings?.deviceId && settings.width && settings.height ? calibrationKey(settings.deviceId, settings.width, settings.height) : '';
  const game = useMemo(() => parsePgn(session.pgn), [session.pgn]);
  const history = useMemo(() => game.history({ verbose: true }), [game]);
  const cursor = ply ?? history.length;
  const initialFen = history[0]?.before ?? game.fen();
  const display = useMemo(() => new Chess(cursor === 0 ? initialFen : history[cursor - 1]?.after ?? game.fen()), [cursor, history, initialFen, game]);
  const savedFen = useMemo(() => positionPattern(game.fen()), [game]);
  const cornerOrder = useMemo(() => validCorners(points) ? oriented(points, rotation) : null, [points, rotation]);
  const wizard = mode === 'browser' && phase >= 1 && phase <= 6;
  const movable = ply === null && !session.finished && (mode === 'manual' || mode === 'browser' && phase === 7 && !tracking);
  const clockAvailable = mode !== 'demo' && !session.finished;
  const boardRef = useRef<HTMLElement>(null);

  function commit(next: Session) {
    current.current = next;
    setSession(next);
  }
  function changeClock(clock: Clock) {
    const own = current.current;
    if (clock.flagged && !own.finished) {
      const next = parsePgn(own.pgn);
      next.setHeader('Result', timeoutResult(next, clock.flagged));
      commit({ ...own, pgn: next.pgn(), clock, finished: true, updated: new Date().toISOString() });
      clearCandidates();
      vision.track(null);
      setTracking(false);
    } else commit({ ...own, clock, updated: new Date().toISOString() });
  }

  function append(sequence: InputMove[], stamp = performance.now(), moveStamps?: number[], evidenceStamps?: Array<number | undefined>, physical = false) {
    const own = current.current;
    if (own.finished) return false;
    try {
      const next = parsePgn(own.pgn);
      const records = [...own.records];
      const confirmedAt = new Date(performance.timeOrigin + performance.now()).toISOString();
      let clock = own.clock;
      let lastMoveAt = stamp;
      for (const [index, proposed] of sequence.entries()) {
        const effectiveStamp = Math.max(clock.since ?? 0, moveStamps?.[index] ?? stamp);
        clock = snapshot(clock, effectiveStamp);
        if (clock.flagged) break;
        if (next.isGameOver()) return false;
        const { from, to, promotion } = proposed;
        const move = next.move({ from, to, promotion });
        if (physical) clock = confirmPhysicalTurn(clock, move.color, next.turn(), effectiveStamp, records.length === 0);
        else if (clock.automatic && clock.since !== null) clock = pressClock(clock, move.color, next.turn(), effectiveStamp);
        else if (!clock.started) clock = { ...clock, active: next.turn() };
        lastMoveAt = effectiveStamp;
        const evidenceStamp = evidenceStamps?.[index];
        records.push({ stamp: new Date(performance.timeOrigin + effectiveStamp).toISOString(), clock: { ...clock.ms },
          confirmedAt, evidenceAt: evidenceStamp === undefined ? undefined : new Date(performance.timeOrigin + evidenceStamp).toISOString(),
          active: clock.active });
      }
      const result = clock.flagged ? timeoutResult(next, clock.flagged) : resultOf(next);
      next.setHeader('Result', result);
      commit({ ...own, mode, pgn: next.pgn(), records, clock: result === '*' ? clock : pauseClock(clock, lastMoveAt),
        updated: new Date().toISOString(), finished: result !== '*' });
      setPly(null);
      setSelected(null);
      return records.length > own.records.length;
    } catch { return false; }
  }

  function clearCandidates() {
    latestCandidates.current = [];
    candidateTiming.current = {};
    setCandidateReady(false);
    setCandidates(previous => previous.length ? [] : previous);
  }
  function applyPhysical(sequence: InputMove[], stamp: number, moveStamps?: number[], evidenceStamps?: Array<number | undefined>) {
    const before = current.current.records.length;
    const applied = append(sequence, stamp, moveStamps, evidenceStamps, true);
    if (current.current.finished) vision.track(null);
    else vision.commitMoves(sequence.slice(0, current.current.records.length - before)
      .map(move => move.from + move.to + (move.promotion ?? '')));
    return applied;
  }

  const vision = useVision(video, mode === 'browser' && !!settings, cornerOrder, model, wizard && phase >= 2, (stamp, update) => {
    if (phase !== 7 || !tracking || current.current.finished) return;
    setTrackStatus(previous => previous === 'CONFIRMED' && update.state === 'SETTLING' ? previous : update.state);
    if (update.candidates) {
      candidateTiming.current = { ...update, availableAt: performance.now() };
      setCandidateReady(true);
      if (moveKey(latestCandidates.current) !== moveKey(update.candidates)) {
        latestCandidates.current = update.candidates;
        setCandidates(update.candidates);
      }
    } else if (['MOTION', 'SETTLING', 'CANDIDATE', 'OCCLUDED'].includes(update.state)) {
      latestCandidates.current = [];
      setCandidateReady(false);
      setCandidates(previous => previous.every(line => line.length === 1 && line[0].promotion)
        ? previous : []);
    } else clearCandidates();
    if (update.moves && applyPhysical(update.moves, stamp, update.moveStamps, update.evidenceStamps)) {
      setConfirmation(update.latency ?? 0);
      setMotionConfirmation(update.motionAt === undefined ? null : performance.now() - update.motionAt);
    }
    if (update.state === 'RECALIBRATION_REQUIRED') { vision.track(null); setTracking(false); }
  });

  useEffect(() => {
    document.documentElement.lang = locale;
    try { localStorage.setItem('cv.language', locale); } catch { /* continue in memory */ }
  }, [locale]);
  useEffect(() => {
    if (session.mode === 'demo') return;
    if (!saveActive(session)) setError('storageFailed');
    const now = parsePgn(session.pgn);
    if (session.records.length || session.finished || (now.getHeaders().White ?? '?') !== '?' || (now.getHeaders().Black ?? '?') !== '?' || now.fen() !== DEFAULT_POSITION) {
      void saveGame(session).catch(() => setError('storageFailed'));
    }
  }, [session]);
  useEffect(() => {
    const flush = () => { if (current.current.mode !== 'demo') saveActive(current.current); };
    const visibility = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', visibility);
    return () => { window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', visibility); };
  }, []);
  useEffect(() => {
    setSaved(undefined);
    if (!cameraKey) return;
    let live = true;
    loadCalibration(cameraKey).then(x => { if (live) setSaved(x); }).catch(() => {});
    return () => { live = false; };
  }, [cameraKey]);
  useEffect(() => {
    if (settings && !vision.workerError) return;
    setTracking(false);
    setReading(false);
    clearCandidates();
    if (phase === 7 || !settings && phase > 1) {
      setTrackStatus('CAMERA_LOST');
      if (!vision.workerError) setPhase(1);
    }
  }, [settings, phase, vision.workerError]);
  useEffect(() => {
    if (session.clock.since === null || session.finished) return;
    const clock = session.clock;
    const remaining = snapshot(clock, performance.now()).ms[clock.active];
    const expire = () => {
      if (current.current.clock !== clock) return;
      const at = snapshot(clock, performance.now());
      if (at.flagged) changeClock(at);
    };
    const timer = window.setTimeout(expire, Math.max(1, remaining + 2));
    document.addEventListener('visibilitychange', expire);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', expire); };
  }, [session.clock, session.finished]);

  const legacy = useRef({ append });
  legacy.current = { append };
  useEffect(() => {
    if (mode !== 'legacy' || !gateway) return;
    let socket: WebSocket;
    try {
      const url = new URL(gateway);
      if (url.protocol !== 'wss:' && !(url.protocol === 'ws:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) throw Error();
      socket = new WebSocket(url);
    } catch { setLegacyStatus('legacyBad'); return; }
    socket.onopen = () => setLegacyStatus('legacyOpen');
    socket.onclose = () => setLegacyStatus('legacyClosed');
    socket.onerror = () => setLegacyStatus('legacyBad');
    socket.onmessage = event => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'warning') { setLegacyStatus('AMBIGUOUS'); return; }
        if (data.type === 'state' && typeof data.pgn === 'string') {
          const next = parsePgn(data.pgn);
          if (next.pgn() !== current.current.pgn) { commit(newSession('legacy', next)); setPly(null); }
        }
        if (data.type === 'move' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(data.uci)) {
          legacy.current.append([{ from: data.uci.slice(0, 2), to: data.uci.slice(2, 4), promotion: data.uci.slice(4) || undefined }]);
        }
      } catch { setLegacyStatus('legacyBad'); }
    };
    return () => { socket.onmessage = null; socket.onclose = null; socket.onopen = null; socket.onerror = null; socket.close(); };
  }, [gateway, mode]);

  function changePhase(next: number) {
    setPhase(next);
    setScanError(null);
    setReading(false);
    if (next !== 7) { vision.track(null); setTracking(false); clearCandidates(); }
  }
  function resetCalibration() {
    setPoints([]);
    setRotation(0);
    setModel(null);
    changePhase(settings ? 2 : 1);
  }
  function reuse() {
    if (!saved) return;
    setPoints(saved.corners);
    setRotation(saved.rotation);
    setModel(saved.model);
    changePhase(5);
  }
  function doScan(kind: Scan, begin = false) {
    setScanError(null);
    setReading(true);
    const verifyCurrent = begin || phase === 7 || saved?.model === model;
    const ok = vision.scan(kind, value => {
      setReading(false);
      if (!value.ok) {
        setScanError(value.error === 'geometry' ? 'autoFailed' : value.error === 'stable' ? 'unstable' : kind === 'empty' ? 'emptyBlocked' : 'scanMismatch');
        return;
      }
      if (value.corners) { setPoints(value.corners); setRotation(0); }
      if (kind === 'empty') changePhase(4);
      if (kind === 'start' && value.model) { setModel(value.model); changePhase(5); }
      if (kind === 'verify' && !begin && phase === 5 && model) {
        if (cameraKey) {
          const calibration = { key: cameraKey, corners: points, rotation, model };
          void saveCalibration(calibration).then(() => setSaved(calibration)).catch(() => setError('storageFailed'));
        }
        changePhase(6);
      }
      if (kind === 'verify' && (begin || phase === 7)) {
        setPhase(7);
        setTracking(true);
        vision.track(current.current.pgn);
        setTrackStatus('IDLE');
        setPanel('moves');
        setPly(null);
        if (current.current.mode !== 'browser') commit({ ...current.current, mode: 'browser' });
        requestAnimationFrame(() => boardRef.current?.focus());
      }
    }, kind === 'verify' ? verifyCurrent ? savedFen : positionPattern(DEFAULT_POSITION) : undefined);
    if (!ok) { setReading(false); setScanError('workerFailed'); }
  }

  function pauseTracking() {
    setTracking(false);
    clearCandidates();
    setMotionConfirmation(null);
    setConfirmation(0);
    vision.track(null);
  }
  function reroute(next: GameMode) {
    if (next !== 'browser') { camera.stop(); changePhase(0); }
    pauseTracking();
    setMode(next);
    const own = current.current;
    if (next !== 'demo' && own.mode !== next) commit({ ...own, mode: next, clock: pauseClock(own.clock, performance.now()) });
    setSelected(null);
    setPly(null);
    setGateway('');
    setLegacyStatus(null);
  }
  function openSession(next: Session) {
    reroute(next.mode);
    if (next.mode === 'browser') changePhase(0);
    commit(next);
    setPanel('moves');
    setModal(null);
  }
  function newGame(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    const choice = values.get('mode') as GameMode;
    const next = new Chess();
    for (const [input, header] of [['white', 'White'], ['black', 'Black']]) {
      const value = String(values.get(input) ?? '').trim();
      if (value) next.setHeader(header, value.replace(/[\r\n]/g, ' '));
    }
    openSession(newSession(choice, next));
    if (choice === 'browser') changePhase(1);
  }
  function finish(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const own = current.current;
    const next = parsePgn(own.pgn);
    next.setHeader('Result', String(new FormData(e.currentTarget).get('result')));
    commit({ ...own, pgn: next.pgn(), clock: pauseClock(own.clock, performance.now()), finished: true, updated: new Date().toISOString() });
    pauseTracking();
    setModal(null);
  }
  function undo() {
    const own = current.current;
    const next = parsePgn(own.pgn);
    if (!next.undo()) return;
    next.setHeader('Result', '*');
    const records = own.records.slice(0, -1);
    const clock = correctClock(own.clock, records.at(-1)?.clock?.w ?? own.clock.base,
      records.at(-1)?.clock?.b ?? own.clock.base, next.turn(), performance.now());
    pauseTracking();
    commit({ ...own, pgn: next.pgn(), records, clock: pauseClock(clock, performance.now()), finished: false, updated: new Date().toISOString() });
    setPly(null);
    setModal(null);
  }
  function fromFen(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      const fen = String(new FormData(e.currentTarget).get('fen')).trim();
      const next = new Chess(fen);
      const headers = game.getHeaders();
      for (const key of ['White', 'Black']) if (headers[key] && headers[key] !== '?') next.setHeader(key, headers[key]);
      const replacement = newSession(mode === 'legacy' || mode === 'demo' ? 'manual' : mode, next);
      pauseTracking();
      commit(replacement);
      setMode(replacement.mode);
      setPly(null);
      setModal(null);
    } catch { setError('badFen'); }
  }
  function manualMove(source: Square, target: Square) {
    if (!movable || source === target) return false;
    const next = parsePgn(current.current.pgn);
    if (next.moves({ square: source, verbose: true }).some(move => move.to === target && move.promotion)) {
      setPromotion({ from: source, to: target });
      return false;
    }
    return append([{ from: source, to: target }]);
  }
  function clickSquare(square: Square) {
    if (!movable) return;
    if (selected && selected !== square && manualMove(selected, square)) return;
    setSelected(selected === square || game.get(square)?.color !== game.turn() ? null : square);
  }
  function seek(position: number) {
    const n = Math.max(0, Math.min(history.length, position));
    setPly(n === history.length ? null : n);
    setSelected(null);
  }
  function fullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  }

  const headers = game.getHeaders();
  const whiteName = headers.White && headers.White !== '?' ? headers.White : t('white');
  const blackName = headers.Black && headers.Black !== '?' ? headers.Black : t('black');
  const styles: Partial<Record<Square, Record<string, string | number>>> = {};
  const last = history[cursor - 1];
  if (last) {
    styles[last.from] = { backgroundColor: '#cfb95191' };
    styles[last.to] = { backgroundColor: '#cfb951a9' };
  }
  if (selected) styles[selected] = { boxShadow: 'inset 0 0 0 4px #ceef90' };
  if (display.isCheck()) {
    const king = display.board().flat().find(p => p?.color === display.turn() && p.type === 'k');
    if (king) styles[king.square] = { backgroundColor: '#b94044d9' };
  }
  const rows: Array<{ number: number; w?: number; b?: number }> = [];
  history.forEach((move, i) => {
    const number = Number(move.before.split(' ')[5]);
    if (rows.at(-1)?.number !== number) rows.push({ number });
    rows.at(-1)![move.color] = i + 1;
  });
  const trackingKey = trackStatus === 'RECALIBRATION_REQUIRED' || trackStatus === 'CAMERA_LOST' ? trackStatus :
    tracking ? trackStatus : 'paused';
  const diagnostics: Array<[Key, string]> = [
    ['resolution', settings?.width ? settings.width + ' × ' + settings.height : '—'],
    ['requestedTrack', settings?.frameRate?.toFixed(1) ?? '—'],
    ['captureFps', vision.stats.capture ? vision.stats.capture.toFixed(1) : '—'],
    ['processingFps', cornerOrder && vision.stats.processing ? vision.stats.processing.toFixed(1) : '—'],
    ['acquisitionMs', vision.stats.acquisition ? vision.stats.acquisition.toFixed(1) + ' ms' : '—'],
    ['processingMs', cornerOrder && vision.stats.latency ? vision.stats.latency.toFixed(1) + ' ms' : '—'],
    ['readbackMs', vision.stats.readback ? vision.stats.readback.toFixed(1) + ' ms' : '—'],
    ['visionMs', vision.stats.vision ? vision.stats.vision.toFixed(1) + ' ms' : '—'],
    ['confirmationMs', confirmation ? Math.round(confirmation) + ' ms' : '—'],
    ['motionConfirmationMs', motionConfirmation === null ? '—' : Math.round(motionConfirmation) + ' ms'],
    ['presentationGaps', settings ? String(vision.stats.presentationGaps) : '—'],
    ['backpressure', settings ? String(vision.stats.backpressure) : '—'],
    ['transferFailures', settings ? String(vision.stats.transferFailures) : '—'],
    ['frameTransport', vision.stats.transport === 'videoFrame' ? 'VideoFrame → OffscreenCanvas' : vision.stats.transport === 'imageData' ? 'Canvas → ImageData' : '—'],
    ['occupancyConfidence', vision.stats.occupancyConfidence === null ? '—' : Math.round(vision.stats.occupancyConfidence * 100) + '%'],
    ['refreshedSquares', vision.stats.refreshed === null ? '—' : vision.stats.refreshed + ' / 64'],
    ['uncertainSquares', vision.stats.uncertain === null ? '—' : vision.stats.uncertain + ' / 64'],
    ['dropped', settings ? String(vision.stats.dropped) : '—'],
    ['memory', vision.stats.memory ? (vision.stats.memory / (1024 * 1024)).toFixed(1) + ' MiB' : '—'],
  ];
  const readyForConfirmation = candidateReady && performance.now() - (candidateTiming.current.availableAt ?? -Infinity) <= 1000;
  const measures = (items: typeof diagnostics) => <dl className="measurements">{items.map(([key, value]) =>
    <div key={key}><dt>{t(key)}</dt><dd>{value}</dd></div>)}</dl>;
  return <div className={'app view-' + view}>
    <header className="topbar">
      <div className="wordmark"><svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true"><rect x="1" y="1" width="34" height="34" rx="8"/><path d="M10 14v-4h4m8 0h4v4m0 8v4h-4m-8 0h-4v-4m5-7h6v6h-6z"/></svg><span>ChessVision <b>Pro</b></span></div>
      <div className="header-states">
        <span className="status"><i className={settings ? 'on' : ''}/>{t(settings ? 'live' : camera.opening ? 'opening' : 'offline')}</span>
        {mode === 'browser' && <span className="status" aria-live="polite"><i className={tracking ? 'on' : ''}/>{t(trackingKey)}</span>}
      </div>
      <div className="header-actions">
        <select aria-label="Language / Тіл / Язык" value={locale} onChange={e => setLocale(e.target.value as Locale)}>
          <option value="en">English</option><option value="kk">Қазақша</option><option value="ru">Русский</option>
        </select>
        <button className="icon-button" onClick={() => { pauseTracking(); setModal('datasetStudio'); }}
          aria-label={t('datasetStudio')} title={t('datasetStudio')}><Database size={18}/></button>
        <button className="icon-button" onClick={() => setModal('history')} aria-label={t('history')} title={t('history')}><History size={18}/></button>
      </div>
    </header>
    {view !== 'normal' && <button className="exit-view" onClick={() => setView('normal')}>{t('exitView')}</button>}
    <main>
      <div className="workspace-heading">
        <div><h1>{t('board')}</h1><p>{whiteName} <span> / </span> {blackName}</p></div>
        <div className="button-row">
          <label className="inline mode-select"><span>{t('mode')}</span><select aria-label={t('mode')} value={mode} onChange={e => {
            const next = e.target.value as GameMode;
            if (next === 'demo') openSession(sampleGame(sample));
            else if (session.mode === 'demo') openSession(newSession(next));
            else reroute(next);
          }}>
            {(['browser', 'manual', 'demo', 'legacy'] as const).map(x => <option key={x} value={x}>{t(x)}</option>)}
          </select></label>
          <button onClick={() => download('chessvision.pgn', game.pgn() + '\n', 'application/x-chess-pgn')}><Download size={16}/>{t('exportPgn')}</button>
          <button className="primary" onClick={() => setModal('newGame')}>{t('newGame')}</button>
        </div>
      </div>
      {error && <p role="alert" className="notice negative">{t(error)} <button className="quiet" onClick={() => setError(null)}>{t('close')}</button></p>}
      <div className={'workspace' + (wizard ? ' setup-workspace' : '')}>
        <div className="left-column">
          <div hidden={mode !== 'browser'}><CameraPanel t={t} camera={camera} video={video} rectified={vision.canvas} phase={phase}
            setPhase={changePhase} points={points} setPoints={setPoints} rotation={rotation} setRotation={setRotation}
            saved={!!saved} onReuse={reuse} trackReady={!!model} scan={doScan} scanning={reading}
            error={vision.workerError ? 'workerFailed' : scanError} start={() => doScan('verify', true)} reset={resetCalibration}
            abort={() => { camera.stop(); changePhase(0); }}/></div>
          {mode === 'demo' && <section className="panel side-content demo-pane"><label>{t('sample')}<select value={sample} onChange={e => {
            const n = Number(e.target.value); setSample(n); openSession(sampleGame(n));
          }}>{samples.map(([name], i) => <option key={name} value={i}>{name}</option>)}</select></label></section>}
          {mode === 'legacy' && <section className="panel side-content">
            <h2>{t('legacy')}</h2><p className="help">{t('legacyHelp')}</p>
            <form onSubmit={e => { e.preventDefault(); setGateway(legacyAddress); }}>
              <label>{t('legacyUrl')}<input value={legacyAddress} onChange={e => setLegacyAddress(e.target.value)} type="url" required/></label>
              <div className="button-row"><button type="submit">{t('connect')}</button>
                {gateway && <button type="button" onClick={() => { setGateway(''); setLegacyStatus('legacyClosed'); }}>{t('stop')}</button>}</div>
            </form>
            {legacyStatus && <p role="status">{t(legacyStatus)}</p>}
          </section>}
          {mode === 'browser' && !wizard && <section className="panel compact">
            <div className="panel-heading"><h2>{t('diagnostics')}</h2><Camera size={16}/></div>
            {measures(diagnostics.slice(0, 4))}
          </section>}
        </div>

        <section className="board-column" ref={boardRef} tabIndex={0} aria-label={t('board')} onKeyDown={e => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); seek(cursor + (e.key === 'ArrowLeft' ? -1 : 1)); }
        }}>
          <ClockFace clock={session.clock} color="b" name={blackName} t={t}/>
          <div className="board-frame"><Chessboard id="chessvision-board" position={display.fen()} boardOrientation={flipped ? 'black' : 'white'}
            arePiecesDraggable={movable && view === 'normal'} onPieceDrop={manualMove} onSquareClick={view === 'normal' ? clickSquare : undefined}
            customDarkSquareStyle={{ backgroundColor: '#6d8e59' }} customLightSquareStyle={{ backgroundColor: '#e8e9ce' }}
            customSquareStyles={styles} animationDuration={155}/></div>
          <ClockFace clock={session.clock} color="w" name={whiteName} t={t}/>
          <div className="board-actions">
            <span className={'position-status' + (game.isCheck() || session.clock.flagged ? ' warning' : '')} role="status">{t(gameStatus(game, session))}</span>
            <div className="button-row">
              <button className="icon-button" title={t('flip')} aria-label={t('flip')} onClick={() => setFlipped(!flipped)}><RotateCcw size={17}/></button>
              <button className="icon-button" title={t('fullscreen')} aria-label={t('fullscreen')} onClick={fullscreen}><Maximize size={17}/></button>
            </div>
          </div>
          <nav className="replay" aria-label={t('moves')}>
            <button aria-label={t('first')} title={t('first')} disabled={cursor === 0} onClick={() => seek(0)}><ChevronFirst size={19}/></button>
            <button aria-label={t('previous')} title={t('previous')} disabled={cursor === 0} onClick={() => seek(cursor - 1)}><ChevronLeft size={19}/></button>
            <span className="mono">{cursor} / {history.length}</span>
            <button aria-label={t('nextMove')} title={t('nextMove')} disabled={cursor === history.length} onClick={() => seek(cursor + 1)}><ChevronRight size={19}/></button>
            <button aria-label={t('last')} title={t('last')} disabled={cursor === history.length} onClick={() => seek(history.length)}><ChevronLast size={19}/></button>
          </nav>
          {movable && <details className="keyboard-move"><summary>{t('selectSquare')}</summary>
            <form className="button-row" onSubmit={e => {
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              manualMove(fields.get('from') as Square, fields.get('to') as Square);
            }}><label>{t('first')}<select name="from">{squares.map(s => <option key={s}>{s}</option>)}</select></label>
              <label>{t('nextMove')}<select name="to">{squares.map(s => <option key={s}>{s}</option>)}</select></label>
              <button type="submit">{t('apply')}</button></form></details>}
        </section>
        <aside className="right-column">
          <section className="panel game-panel">
            <div className="tabs" aria-label={t('board')}>
              {(['moves', 'analysis', 'diagnostics'] as const).map(key => <button key={key} aria-pressed={panel === key}
                className={panel === key ? 'selected' : ''} onClick={() => setPanel(key)}>{t(key)}</button>)}
            </div>
            {!!candidates.length && <div className="decision" role="group" aria-label={t('AMBIGUOUS')} aria-busy={!readyForConfirmation}>
              <strong>{t(candidates.every(s => s[0]?.promotion) ? 'promotion' : 'AMBIGUOUS')}</strong>
              <div className="button-row">{candidates.map(sequence => <button disabled={!readyForConfirmation} key={sequence.map(m => m.lan).join(' ')}
                onClick={() => {
                  if (!latestCandidates.current.includes(sequence) || performance.now() - (candidateTiming.current.availableAt ?? -Infinity) > 1000) return;
                  const { evidenceStamps, motionAt } = candidateTiming.current;
                  const stamp = performance.now();
                  const evidenceTimes = sequence.length === 1 && evidenceStamps?.[0] !== undefined ? [evidenceStamps[0]] : undefined;
                  if (applyPhysical(sequence, stamp, evidenceTimes, evidenceStamps)) {
                    setMotionConfirmation(motionAt === undefined ? null : performance.now() - motionAt);
                    setConfirmation(0);
                    clearCandidates();
                    setTrackStatus('CONFIRMED');
                  }
                }}>{sequence.length === 1 && sequence[0].promotion ? t(sequence[0].promotion as Choice) : sequence.map(m => m.san).join(' ')}</button>)}</div>
            </div>}
            {panel === 'moves' && <>
              <div className="move-labels"><span>#</span><span>{t('white')}</span><span>{t('black')}</span></div>
              <div className="move-list" data-testid="move-list">
                {rows.length ? rows.map(row => <div className="move-entry" key={row.number}><span>{row.number}</span>
                  {(['w', 'b'] as const).map(color => {
                    const n = row[color]; const move = n ? history[n - 1] : null;
                    const stamp = n ? session.records[n - 1]?.stamp : null;
                    return move && n ? <button key={color} aria-current={n === cursor ? 'step' : undefined}
                      onClick={() => seek(n)}><strong>{move.san}</strong>{stamp && <time dateTime={stamp} title={new Date(stamp).toLocaleString(locale)}>
                      {new Date(stamp).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}</time>}</button> :
                      <span key={color} className="empty-san">—</span>;
                  })}</div>) : <p className="help">{t('noMoves')}</p>}
              </div>
              <div className="move-count"><span>{t('halfMoves')}</span><b className="mono">{history.length}</b>
                {session.finished && <span>{game.getHeaders().Result}</span>}</div>
            </>}
            {panel === 'analysis' && <ReviewPanel t={t} game={game} allowed={session.finished} ply={cursor} seek={seek}/>}
            {panel === 'diagnostics' && <div className="side-content">{measures(diagnostics)}</div>}
          </section>
          <section className="panel session-tools">
            <div className="panel-heading"><h2>{t('timeControl')}</h2><span className="mono muted">{session.clock.base / 60_000} + {session.clock.increment / 1000}</span></div>
            <div className="button-row">
              <button disabled={!clockAvailable} onClick={() => {
                const clock = current.current.clock, now = performance.now();
                changeClock(clock.since !== null ? pauseClock(clock, now) : resumeClock(clock, now));
              }}>{t(session.clock.since !== null ? 'pauseClock' : session.clock.started ? 'resumeClock' : 'startClock')}</button>
              <button disabled={!clockAvailable || session.clock.automatic || session.clock.since === null}
                onClick={() => { const clock = current.current.clock; changeClock(pressClock(clock, clock.active,
                  clock.active === 'w' ? 'b' : 'w', performance.now())); }}>{t('press')}</button>
              <button disabled={!clockAvailable} onClick={() => {
                const clock = current.current.clock;
                changeClock(makeClock(clock.base / 60_000, clock.increment / 1000, game.turn(), clock.automatic));
              }}>{t('resetClock')}</button>
              <button disabled={!clockAvailable} onClick={() => {
                setMinutes(session.clock.base / 60_000); setIncrement(session.clock.increment / 1000);
                const match = (Object.keys(presets) as Array<keyof typeof presets>).find(p => presets[p][0] * 60000 === session.clock.base && presets[p][1] * 1000 === session.clock.increment);
                setPreset(match ?? 'custom'); setModal('timeControl');
              }}>{t('timeControl')}</button>
              <button disabled={!clockAvailable} onClick={() => setModal('correction')}>{t('correction')}</button>
            </div>
          </section>
          <section className="panel session-tools">
            <div className="button-row">
              <button onClick={() => setModal('corrections')} disabled={mode === 'demo'}>{t('corrections')}</button>
              {mode === 'browser' && phase === 7 && <button disabled={reading || trackStatus === 'RECALIBRATION_REQUIRED' || session.finished}
                onClick={() => tracking ? pauseTracking() : doScan('verify')}>{t(reading ? 'working' : tracking ? 'pauseTracking' : 'resumeTracking')}</button>}
              <button onClick={() => setModal('endGame')} disabled={session.finished}>{t('endGame')}</button>
            </div>
            <div className="button-row"><button onClick={() => setView('spectator')}>{t('spectator')}</button>
              <button onClick={() => setView('projector')}>{t('projector')}</button></div>
          </section>
        </aside>
      </div>
    </main>
    {promotion && <Dialog t={t} title={t('promotion')} close={() => setPromotion(null)}><div className="dialog-content button-row">
      {promos.map(p => <button key={p} onClick={() => { append([{ ...promotion, promotion: p }]); setPromotion(null); }}>{t(p)}</button>)}
    </div></Dialog>}
    {modal === 'datasetStudio' && <Dialog t={t} title={t('datasetStudio')} close={() => setModal(null)}>
      <DatasetStudio t={t} gameFen={game.fen()} ready={!!settings && !!model && phase === 7 && !vision.workerError && trackStatus !== 'RECALIBRATION_REQUIRED'}
        capture={(fen, done) => vision.scan('dataset', done, undefined, fen)}/>
    </Dialog>}
    {modal === 'history' && <Dialog t={t} title={t('history')} close={() => setModal(null)}>
      <GameLibrary t={t} current={session} onOpen={openSession} onDeleteCurrent={() => openSession(newSession('browser'))}/>
    </Dialog>}
    {modal === 'newGame' && <Dialog t={t} title={t('newGame')} close={() => setModal(null)}>
      <form className="dialog-content" onSubmit={newGame}>
        <div className="fields paired"><label>{t('white')}<input name="white" maxLength={64}/></label>
          <label>{t('black')}<input name="black" maxLength={64}/></label>
          <label>{t('mode')}<select name="mode" defaultValue={mode === 'demo' ? 'manual' : mode}>
            {(['browser', 'manual', 'legacy'] as const).map(x => <option key={x} value={x}>{t(x)}</option>)}</select></label></div>
        <button className="primary" type="submit">{t('startGame')}</button>
      </form>
    </Dialog>}
    {modal === 'endGame' && <Dialog t={t} title={t('endGame')} close={() => setModal(null)}>
      <form className="dialog-content" onSubmit={finish}><label>{t('result')}<select name="result">
        <option value="*">{t('unknownResult')}</option><option>1-0</option><option>0-1</option><option>1/2-1/2</option>
      </select></label><button className="primary" type="submit">{t('endGame')}</button></form>
    </Dialog>}
    {modal === 'timeControl' && <Dialog t={t} title={t('timeControl')} close={() => setModal(null)}>
      <form className="dialog-content" onSubmit={e => {
        e.preventDefault();
        changeClock(makeClock(minutes, increment, game.turn(), new FormData(e.currentTarget).get('automatic') === 'on'));
        setModal(null);
      }}>
        <div className="fields paired"><label>{t('timeControl')}<select value={preset} onChange={e => {
          const next = e.target.value as typeof preset; setPreset(next);
          if (next !== 'custom') { setMinutes(presets[next][0]); setIncrement(presets[next][1]); }
        }}>{(['Bullet', 'Blitz', 'Rapid', 'Classical', 'custom'] as const).map(x => <option key={x} value={x}>{t(x.toLowerCase() as Key)}</option>)}</select></label>
          <label>{t('minutes')}<input type="number" min="0.1" max="600" step="any" required value={minutes} onChange={e => { setPreset('custom'); setMinutes(Number(e.target.value)); }}/></label>
          <label>{t('increment')}<input type="number" min="0" max="600" step="any" required value={increment} onChange={e => { setPreset('custom'); setIncrement(Number(e.target.value)); }}/></label>
        </div>
        <label className="checkbox"><input type="checkbox" name="automatic" defaultChecked={session.clock.automatic}/>{t('automatic')}</label>
        <p className="help">{t('automaticHelp')}</p><button type="submit" className="primary">{t('apply')}</button>
      </form>
    </Dialog>}
    {modal === 'correction' && <Dialog t={t} title={t('correction')} close={() => setModal(null)}>
      <form className="dialog-content" onSubmit={e => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);
        changeClock(correctClock(current.current.clock, Number(values.get('w')) * 1000, Number(values.get('b')) * 1000,
          values.get('active') as Color, performance.now()));
        setModal(null);
      }}><div className="fields paired">{(['w', 'b'] as const).map(color =>
        <label key={color}>{t(color === 'w' ? 'white' : 'black')} · {t('seconds')}
          <input type="number" name={color} min="0" max="36000" step="any" required
            defaultValue={(snapshot(session.clock, performance.now()).ms[color] / 1000).toFixed(1)}/></label>)}
        <label>{t('press')}<select name="active" defaultValue={session.clock.active}><option value="w">{t('white')}</option><option value="b">{t('black')}</option></select></label>
      </div><button type="submit" className="primary">{t('apply')}</button></form>
    </Dialog>}
    {modal === 'corrections' && <Dialog t={t} title={t('corrections')} close={() => setModal(null)}>
      <div className="dialog-content"><p className="help">{t('fenHelp')}</p>
        {error === 'badFen' && <p role="alert" className="notice negative">{t(error)}</p>}
        <button disabled={!history.length} onClick={undo}>{t('undo')}</button>
        <form onSubmit={fromFen}><label>{t('fen')}<input name="fen" defaultValue={game.fen()} required/></label>
          <button className="primary" type="submit">{t('fromFen')}</button></form>
      </div>
    </Dialog>}
  </div>;
}
createRoot(document.getElementById('root')!).render(<App/>);

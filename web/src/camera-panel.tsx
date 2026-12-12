import { useRef, type CSSProperties, type RefObject } from 'react';
import { Camera, Crosshair } from 'lucide-react';
import { type useCamera, resolutions } from './camera';
import { BOARD_SIZE, homography, oriented, project, UNIT, validCorners, type Orientation, type Point } from './geometry';
import type { Key, Translate } from './i18n';
import type { Scan } from './vision.worker';

const stages = ['selectCamera', 'geometry', 'emptyScan', 'startScan', 'validation', 'startGame'] as const;
const names = ['a8', 'h8', 'h1', 'a1'];
const numericControls = ['exposureCompensation', 'exposureTime', 'focusDistance', 'colorTemperature'] as const;
const modeControls = ['exposureMode', 'focusMode', 'whiteBalanceMode'] as const;
const constrain = (n: number) => Math.max(0, Math.min(1, n));
type NumericCapability = { min: number; max: number; step: number };

type Props = {
  t: Translate; video: RefObject<HTMLVideoElement>; rectified: RefObject<HTMLCanvasElement>;
  camera: ReturnType<typeof useCamera>; phase: number; setPhase: (phase: number) => void;
  points: Point[]; setPoints: (points: Point[]) => void; rotation: Orientation; setRotation: (rotation: Orientation) => void;
  saved: boolean; onReuse: () => void; trackReady: boolean;
  scan: (kind: Scan) => void; scanning: boolean; error: Key | null;
  start: () => void; reset: () => void; abort: () => void;
};

export function CameraPanel(p: Props) {
  const { camera, t, phase, points } = p;
  const surface = useRef<HTMLDivElement>(null);
  const dragging = useRef(-1);
  const overlay = useRef<SVGSVGElement>(null);
  const caps = camera.capabilities;
  const actual = camera.settings as (MediaTrackSettings & Record<string, unknown>) | null;
  const orientation = oriented(points, p.rotation);
  const valid = validCorners(points);
  const matrix = valid ? homography(UNIT, orientation) : null;
  const lines = matrix ? Array.from({ length: 9 }, (_, i) => i / 8).flatMap(i => [
    [project(matrix, i, 0), project(matrix, i, 1)], [project(matrix, 0, i), project(matrix, 1, i)],
  ]) : [];
  function pointAt(e: React.PointerEvent) {
    const bounds = surface.current!.getBoundingClientRect();
    return { x: constrain((e.clientX - bounds.left) / bounds.width), y: constrain((e.clientY - bounds.top) / bounds.height) };
  }
  function move(index: number, point: Point) {
    p.setPoints(points.map((old, i) => i === index ? point : old));
  }
  const wizard = phase >= 1 && phase <= 6;
  return <section className="panel camera-panel" aria-label={t('camera')}>
    <div className="panel-heading"><h2><Camera size={18}/>{wizard ? t(stages[phase - 1]) : t('camera')}</h2>
      {wizard && <span className="mono muted">{phase} / 6</span>}</div>
    {wizard && <ol className="steps" aria-label={t('setup')}>{stages.map((stage, i) =>
      <li className={i + 1 === phase ? 'step-current' : ''} aria-current={i + 1 === phase ? 'step' : undefined} key={stage}>{t(stage)}</li>)}</ol>}
    <div className={'camera-views' + (wizard && phase >= 2 && valid && !!actual ? ' split-preview' : '')}>
      <div className="video-wrap" ref={surface} style={{ '--video-ratio': actual?.width && actual.height ? actual.width + ' / ' + actual.height : '16 / 10' } as CSSProperties}>
        <video ref={p.video} aria-label={t('preview')} playsInline autoPlay muted />
        {!actual && <div className="camera-empty"><Crosshair size={25}/><span>{t(camera.opening ? 'opening' : 'offline')}</span></div>}
        {actual && wizard && phase >= 2 && <svg ref={overlay} className={'grid-overlay' + (phase === 2 ? ' adjustable' : '')} aria-label={t('geometry')}
          viewBox="0 0 1000 1000" preserveAspectRatio="none"
          onPointerDown={e => {
            if (phase !== 2 || e.button !== 0 || points.length >= 4 || e.target !== e.currentTarget) return;
            p.setPoints([...points, pointAt(e)]);
          }}
          onPointerMove={e => { if (dragging.current >= 0 && phase === 2) move(dragging.current, pointAt(e)); }}
          onPointerUp={() => { dragging.current = -1; }}
          onPointerCancel={() => { dragging.current = -1; }}>
          {lines.map(([a, b], i) => <line key={i} x1={a.x * 1000} x2={b.x * 1000} y1={a.y * 1000} y2={b.y * 1000}/>)}
          {points.map((point, i) => <circle key={i} cx={point.x * 1000} cy={point.y * 1000} r="14" role={phase === 2 ? 'button' : undefined}
            aria-label={t('selectCorner') + ' ' + names[(i - p.rotation / 90 + 4) % 4]} tabIndex={phase === 2 ? 0 : undefined}
            onPointerDown={e => {
              if (phase !== 2) return;
              e.stopPropagation();
              dragging.current = i;
              overlay.current?.setPointerCapture(e.pointerId);
            }}
            onKeyDown={e => {
              const change = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
              if (!change) return;
              e.preventDefault();
              const factor = e.shiftKey ? 0.02 : 0.003;
              move(i, { x: constrain(point.x + change[0] * factor), y: constrain(point.y + change[1] * factor) });
            }}/>)}
        </svg>}
        {actual && wizard && phase >= 2 && (valid ? orientation : points).map((point, i) =>
          <span key={i} className="corner-label mono" style={{ left: point.x * 100 + '%', top: point.y * 100 + '%' }}>{names[i]}</span>)}
      </div>
      {wizard && phase >= 2 && valid && actual && <figure className="rectified">
        <div><canvas ref={p.rectified} width={BOARD_SIZE} height={BOARD_SIZE} aria-label={t('rectified')}/>
          <span>a8</span><span>h8</span><span>a1</span><span>h1</span></div>
        <figcaption>{t('rectified')}</figcaption>
      </figure>}
    </div>
    <div className="camera-controls">
      {camera.issue && <p role="alert" className="notice negative">{t(camera.issue)}</p>}
      {p.error && <p role="alert" className="notice negative">{t(p.error)}</p>}
      {phase === 0 && <div className="button-row"><button className="primary" onClick={() => p.setPhase(1)}>{t('setup')}</button></div>}
      {(phase === 1 || phase === 7 || !actual && wizard) && <details open={phase === 1 || !actual && wizard}>
        <summary>{t('selectCamera')}</summary>
        <div className="fields">
          <label>{t('camera')}<select value={camera.preference.deviceId}
            onChange={e => camera.setPreference({ ...camera.preference, deviceId: e.target.value })}>
            <option value="">{t('defaultDevice')}</option>
            {camera.preference.deviceId && !camera.devices.some(d => d.deviceId === camera.preference.deviceId) &&
              <option value={camera.preference.deviceId}>{t('missing')}</option>}
            {camera.devices.filter(d => d.deviceId).map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || t('camera') + ' ' + (i + 1)}</option>)}
          </select></label>
          <label>{t('requestedSize')}<select value={camera.preference.size} onChange={e => camera.setPreference({ ...camera.preference, size: Number(e.target.value) })}>
            {resolutions.map(([w, h], i) => <option key={w} value={i}>{w} × {h}</option>)}
          </select></label>
          <label>{t('requestedFps')}<select value={camera.preference.fps} onChange={e => camera.setPreference({ ...camera.preference, fps: Number(e.target.value) })}>
            <option value={30}>30 FPS</option><option value={60}>60 FPS</option>
          </select></label>
        </div>
        <div className="button-row">
          <button onClick={() => { p.setPhase(1); void camera.start(); }} disabled={camera.opening}
            className={!actual ? 'primary' : ''}>{t(actual ? 'change' : camera.issue ? 'reconnect' : 'connect')}</button>
          {actual && <button onClick={() => { camera.stop(); p.setPhase(1); }}>{t('stop')}</button>}
        </div>
      </details>}
      {actual && caps && [...modeControls, ...numericControls].some(key => key in caps) && <details>
        <summary>{t('controls')}</summary><div className="fields">
          {modeControls.map(key => Array.isArray(caps[key]) && !!caps[key].length && <label key={key}>{t(key)}
            <select value={String(actual[key] ?? '')} onChange={e => void camera.control(key, e.target.value)}>
              {!actual[key] && <option value="">—</option>}
              {(caps[key] as string[]).map(mode => <option key={mode} value={mode}>
                {mode === 'continuous' || mode === 'singleShot' || mode === 'manual' ? t(mode) : mode}</option>)}
            </select></label>)}
          {numericControls.map(key => {
            const cap = caps[key] as NumericCapability | undefined;
            return cap && cap.min < cap.max && <label key={key}>{t(key)}
              <input type="number" min={cap.min} max={cap.max} step={cap.step || 'any'} key={String(actual[key])}
                defaultValue={typeof actual[key] === 'number' ? actual[key] : undefined}
                onBlur={e => { if (e.target.value && e.target.validity.valid) void camera.control(key, Number(e.target.value)); }}
                onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}/>
            </label>;
          })}
        </div>{camera.controlFailed && <p role="status">{t('controlFailed')}</p>}</details>}
      {actual && phase === 1 && <div className="button-row">
        <button className="primary" onClick={() => p.setPhase(2)}>{t('next')}</button>
        {p.saved && <button onClick={p.onReuse}>{t('useSaved')}</button>}
      </div>}
      {actual && phase === 2 && <>
        <p className="help">{t('cornerHelp')} {points.length < 4 && <strong>{t('selectCorner')} {names[points.length]}</strong>}</p>
        {!valid && points.length === 4 && <p className="notice negative" role="alert">{t('badCorners')}</p>}
        <div className="button-row">
          <button onClick={() => p.scan('auto')} disabled={p.scanning}>{t(p.scanning ? 'working' : 'autoBoard')}</button>
          <button onClick={() => p.setPoints(points.slice(0, -1))} disabled={!points.length || p.scanning}>{t('undo')}</button>
          <button onClick={p.reset}>{t('reset')}</button>
          <button onClick={() => {
            const point = UNIT[points.length];
            if (point) p.setPoints([...points, { x: 0.2 + point.x * 0.6, y: 0.2 + point.y * 0.6 }]);
          }} disabled={points.length >= 4 || p.scanning}>{t('selectCorner')} {names[points.length] ?? '✓'}</button>
        </div>
        <div className="button-row">
          <label className="inline">{t('rotation')}<select value={p.rotation} onChange={e => p.setRotation(Number(e.target.value) as Orientation)} disabled={!valid}>
            {[0, 90, 180, 270].map(a => <option key={a} value={a}>{a}°</option>)}
          </select></label>
          <button onClick={() => p.setPoints([points[0], points[3], points[2], points[1]])} disabled={!valid}>{t('mirror')}</button>
          <button className="primary" disabled={!valid || p.scanning} onClick={() => p.setPhase(3)}>{t('confirmCorners')}</button>
        </div>
      </>}
      {actual && phase >= 3 && phase <= 6 && <>
        <p className="help">{t(phase === 3 ? 'emptyHelp' : phase === 4 ? 'startHelp' : phase === 5 ? 'verifyHelp' : 'startReady')}</p>
        <div className="button-row">
          <button onClick={p.reset}>{t('recalibrate')}</button>
          <button className="primary" disabled={p.scanning || phase === 6 && !p.trackReady}
            onClick={() => phase === 6 ? p.start() : p.scan(phase === 3 ? 'empty' : phase === 4 ? 'start' : 'verify')}>
            {t(p.scanning ? 'working' : phase === 6 ? 'startGame' : phase === 5 ? 'verify' : 'scan')}</button>
        </div>
      </>}
      {phase === 7 && <div className="button-row"><button onClick={p.reset}>{t('recalibrate')}</button></div>}
      {wizard && <button className="quiet" onClick={p.abort}>{t('cancel')}</button>}
      <p className="help camera-privacy">{t('privacy')}</p>
    </div>
  </section>;
}

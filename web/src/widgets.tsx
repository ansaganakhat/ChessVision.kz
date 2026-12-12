import { useEffect, useRef, useState, type ReactNode } from 'react';
import { type Color } from 'chess.js';
import { formatClock, snapshot, type Clock } from './clock';
import type { Translate } from './i18n';

export function Dialog({ title, children, close, t }: { title: string; children: ReactNode; close: () => void; t: Translate }) {
  const element = useRef<HTMLDialogElement>(null);
  useEffect(() => { element.current?.showModal(); }, []);
  return <dialog ref={element} onCancel={e => { e.preventDefault(); close(); }}>
    <div className="panel-heading"><h2>{title}</h2><button type="button" aria-label={t('close')} onClick={close}>×</button></div>
    {children}
  </dialog>;
}

export function ClockFace({ clock, color, name, t }: { clock: Clock; color: Color; name: string; t: Translate }) {
  const [value, setValue] = useState(clock.ms[color]);
  const active = clock.active === color;
  useEffect(() => {
    const tick = () => setValue(snapshot(clock, performance.now()).ms[color]);
    tick();
    if (active && clock.since !== null) {
      const timer = window.setInterval(tick, 87);
      document.addEventListener('visibilitychange', tick);
      return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
    }
  }, [clock, color, active]);
  return <div className={'clock-line ' + (active && clock.since !== null ? 'clock-active' : '') + (clock.flagged === color ? ' clock-flagged' : '')}>
    <div><i className={'piece-color ' + (color === 'w' ? 'piece-white' : 'piece-black')}/><span>{name}</span></div>
    <output aria-label={name + ' ' + t('timeControl')} data-testid={'clock-' + color}>{formatClock(value)}</output>
  </div>;
}

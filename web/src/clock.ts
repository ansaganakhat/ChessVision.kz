import type { Color } from 'chess.js';

export type Clock = {
  ms: Record<Color, number>; active: Color; base: number; increment: number;
  since: number | null; started: boolean; flagged: Color | null; automatic: boolean;
};
export const presets = { Bullet: [1, 0], Blitz: [5, 0], Rapid: [10, 5], Classical: [30, 20] } as const;

export function makeClock(minutes = 5, seconds = 0, active: Color = 'w', automatic = false): Clock {
  const base = minutes * 60_000;
  return { ms: { w: base, b: base }, base, increment: seconds * 1000, active, since: null, started: false, flagged: null, automatic };
}

export function snapshot(clock: Clock, now: number): Clock {
  if (clock.since === null) return clock;
  const remaining = Math.max(0, clock.ms[clock.active] - Math.max(0, now - clock.since));
  return { ...clock, ms: { ...clock.ms, [clock.active]: remaining }, since: remaining > 0 ? now : null,
    flagged: remaining > 0 ? null : clock.active };
}

export function pauseClock(clock: Clock, now: number): Clock {
  return { ...snapshot(clock, now), since: null };
}

export function resumeClock(clock: Clock, now: number): Clock {
  if (clock.flagged || clock.since !== null) return clock;
  return { ...clock, since: now, started: true };
}

export function pressClock(clock: Clock, mover: Color, next: Color, now: number): Clock {
  const charged = snapshot(clock, now);
  if (charged.flagged || charged.since === null || charged.active !== mover) return charged;
  return { ...charged, active: next, ms: { ...charged.ms, [mover]: charged.ms[mover] + charged.increment } };
}

export function confirmPhysicalTurn(clock: Clock, mover: Color, next: Color, stamp: number, firstMove: boolean) {
  if (clock.automatic && clock.since === null && !clock.started && !clock.flagged && firstMove && mover === 'w') {
    return resumeClock({ ...clock, active: next }, stamp);
  }
  return clock.automatic && clock.since !== null ? pressClock(clock, mover, next, stamp)
    : !clock.started ? { ...clock, active: next } : clock;
}

export function correctClock(clock: Clock, w: number, b: number, active: Color, now: number): Clock {
  const ms = { w, b };
  return { ...clock, ms, active, since: clock.since !== null && ms[active] > 0 ? now : null, flagged: null };
}

export function formatClock(ms: number) {
  const tenths = Math.ceil(Math.max(0, ms) / 100);
  const seconds = tenths < 100 ? Math.floor(tenths / 10) : Math.ceil(tenths / 10);
  const duration = [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, '0')).join(':');
  return tenths > 0 && tenths < 100 ? duration + '.' + tenths % 10 : duration;
}

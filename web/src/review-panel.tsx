import { useEffect, useRef, useState } from 'react';
import type { Chess } from 'chess.js';
import { analyzeGame, STOCKFISH_SOURCE, validateReview, type Review } from './stockfish';
import type { Key, Translate } from './i18n';

const category: Key[] = ['Best', 'Excellent', 'Good', 'Inaccuracy', 'Mistake', 'Blunder'];
const graphY = (cp: number) => 50 - Math.tanh(cp / 450) * 46;

export function ReviewPanel({ t, game, allowed, ply, seek }: {
  t: Translate; game: Chess; allowed: boolean; ply: number; seek: (n: number) => void;
}) {
  const [analysis, setAnalysis] = useState<Review | null>(null);
  const [limit, setLimit] = useState<'depth' | 'time'>('depth');
  const [depth, setDepth] = useState(10);
  const [time, setTime] = useState(350);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<Key | null>(null);
  const ref = useRef<ReturnType<typeof analyzeGame> | null>(null);
  const version = useRef(0);
  const moves = game.history();
  useEffect(() => {
    setAnalysis(null);
    setProgress(null);
    setError(null);
    return () => { ref.current?.cancel(); ref.current = null; version.current += 1; };
  }, [allowed, game]);

  async function run() {
    if (!allowed || ref.current || !moves.length) return;
    setError(null);
    setProgress(0);
    let job: ReturnType<typeof analyzeGame> | null = null;
    try {
      job = analyzeGame(game, limit === 'depth' ? { depth } : { movetime: time }, setProgress);
      ref.current = job;
      const report = await job.promise;
      if (ref.current === job) setAnalysis(report);
    } catch (e) {
      if ((!job || ref.current === job) && !(e instanceof DOMException && e.name === 'AbortError')) setError('analysisFailed');
    } finally {
      if (ref.current === job) { ref.current = null; setProgress(null); }
    }
  }

  async function importFile(file: File) {
    const generation = version.current;
    try {
      const report = validateReview(JSON.parse(await file.text()), moves);
      if (version.current === generation) { setAnalysis(report); setError(null); }
    } catch { if (version.current === generation) setError('importFailed'); }
  }
  if (!allowed) return <section className="side-content"><p>{t('analysisLocked')}</p></section>;
  const selected = analysis?.moves[Math.max(0, Math.min(ply - 1, moves.length - 1))];
  const value = selected && (ply === 0 ? selected.before : selected.after);
  const cp = value?.cp ?? (ply === 0 ? 0 : selected?.white_eval_cp);
  return <section className="side-content analysis">
    <form onSubmit={e => { e.preventDefault(); void run(); }}>
      <div className="fields paired">
        <label>Stockfish 17.1<select aria-label={t('analysis')} value={limit} onChange={e => setLimit(e.target.value as typeof limit)}>
          <option value="depth">{t('depth')}</option><option value="time">{t('moveTime')}</option></select></label>
        {limit === 'depth' ? <label>{t('depth')}<input type="number" min={4} max={22} required value={depth}
          onChange={e => setDepth(Number(e.target.value))}/></label> : <label>{t('moveTime')}<input type="number"
          min={50} max={10000} step={50} required value={time} onChange={e => setTime(Number(e.target.value))}/></label>}
      </div>
      <div className="button-row">
        <button type="submit" className="primary" disabled={!moves.length || progress !== null}>{t('analyze')}</button>
        {progress !== null && <button type="button" onClick={() => {
          ref.current?.cancel(); ref.current = null; setProgress(null);
        }}>{t('cancel')}</button>}
      </div>
    </form>
    {progress !== null && <p role="status">{t('analyzing')} {progress} / {moves.length}</p>}
    {error && <p role="alert" className="notice negative">{t(error)}</p>}
    <label className="file-label">{t('importAnalysis')}<input type="file" accept=".json,application/json" disabled={progress !== null}
      onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void importFile(file); }}/></label>
    {analysis && selected && <>
      <dl className="measurements">
        <div><dt>{t('accuracy')} · {t('white')}</dt><dd>{analysis.white_accuracy === null ? '—' : analysis.white_accuracy + '%'}</dd></div>
        <div><dt>{t('accuracy')} · {t('black')}</dt><dd>{analysis.black_accuracy === null ? '—' : analysis.black_accuracy + '%'}</dd></div>
        <div><dt>{t('eval')}</dt><dd>{value?.mate !== null && value?.mate !== undefined ? t('mateIn') + ' ' + value.mate : cp + ' ' + t('cp')}</dd></div>
        {value?.best && <div><dt>{t('bestMove')}</dt><dd>{value.best}</dd></div>}
      </dl>
      <meter className="eval-meter" aria-label={t('eval')} min={0} max={100}
        value={100 - graphY(value?.mate ? Math.sign(value.mate) * 10000 : cp ?? 0)}/>
      {!!value?.pv.length && <p className="help">{t('pv')} <code>{value.pv.join(' ')}</code></p>}
      <div className="eval-graph"><svg viewBox="0 0 280 100" preserveAspectRatio="none" role="img" aria-label={t('eval')}>
        <path d="M0 50 H280" stroke="#607168" strokeDasharray="3 4" fill="none"/>
        <polyline points={analysis.moves.map((m, i) => ((i / Math.max(1, analysis.moves.length - 1)) * 280) + ',' + graphY(m.white_eval_cp)).join(' ')}
          stroke="#a8cb7b" strokeWidth="2" fill="none"/>
      </svg></div>
      <div className="review-list">{analysis.moves.map(m => <button key={m.ply} className={m.ply === ply ? 'selected' : ''}
        onClick={() => seek(m.ply)}><span>{m.ply}. {m.san}</span>
        <span>{category.includes(m.classification as Key) ? t(m.classification as Key) : m.classification}</span>
        <small>{m.loss_cp} {t('cp')}</small></button>)}</div>
    </>}
    <div className="license"><a href={STOCKFISH_SOURCE}>{t('source')}</a><a href={import.meta.env.BASE_URL + 'engine/COPYING.txt'}>{t('license')}</a></div>
  </section>;
}

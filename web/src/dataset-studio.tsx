import { useEffect, useState } from 'react';
import { Chess } from 'chess.js';
import { classNames, exportDataset, splits, type DatasetSample, type Split } from './dataset';
import { BOARD_SIZE } from './geometry';
import type { Key, Translate } from './i18n';
import { deleteSample, listSamples, saveSample } from './storage';
import type { ScanResult } from './vision.worker';

type Capture = (fen: string, done: (value: ScanResult) => void) => boolean;

function Overlay({ sample, t }: { sample: DatasetSample; t: Translate }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const src = URL.createObjectURL(sample.image);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [sample.image]);
  return <div className="dataset-preview">
    {url && <img src={url} alt={t('datasetPreview')} loading="lazy"/>}
    <svg viewBox="0 0 1000 1000" aria-hidden="true">
      {sample.boxes.map((box, index) => <rect key={index} x={(box.x - box.width / 2) * 1000}
        y={(box.y - box.height / 2) * 1000} width={box.width * 1000} height={box.height * 1000}
        className={box.label < 6 ? 'white-box' : 'black-box'}><title>{classNames[box.label]}</title></rect>)}
    </svg>
  </div>;
}

async function imageBlob(rgba: Uint8ClampedArray) {
  const canvas = document.createElement('canvas');
  canvas.width = BOARD_SIZE;
  canvas.height = BOARD_SIZE;
  const context = canvas.getContext('2d');
  if (!context) throw Error('Image canvas unavailable');
  context.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, BOARD_SIZE, BOARD_SIZE), 0, 0);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob =>
    blob ? resolve(blob) : reject(Error('Image encoding failed')), 'image/jpeg', 0.93));
}

export function DatasetStudio({ t, gameFen, capture, ready }: {
  t: Translate; gameFen: string; capture: Capture; ready: boolean;
}) {
  const [fen, setFen] = useState(gameFen);
  const [verified, setVerified] = useState(false);
  const [split, setSplit] = useState<Split>('train');
  const [samples, setSamples] = useState<DatasetSample[]>([]);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState<Key | null>(null);
  const [pending, setPending] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const current = samples.find(sample => sample.id === selected);
  useEffect(() => {
    let open = true;
    listSamples().then(items => {
      if (!open) return;
      items.sort((a, b) => b.date.localeCompare(a.date));
      setSamples(items);
      setSelected(items[0]?.id ?? '');
    }).catch(() => { if (open) setError('storageFailed'); });
    return () => { open = false; };
  }, []);
  useEffect(() => { if (!ready) setPending(false); }, [ready]);

  function collect() {
    if (!ready || !verified || pending) return;
    setError(null);
    let position: string;
    try { position = new Chess(fen.trim()).fen(); }
    catch { setError('badFen'); return; }
    setPending(true);
    const started = capture(position, async result => {
      try {
        if (!result.sample) { setError(result.error === 'stable' ? 'unstable' : 'scanMismatch'); return; }
        const sample: DatasetSample = { id: crypto.randomUUID(), fen: position, split,
          date: new Date().toISOString(), image: await imageBlob(result.sample.rgba), boxes: result.sample.boxes };
        await saveSample(sample);
        setSamples(items => [sample, ...items]);
        setSelected(sample.id);
        setVerified(false);
      } catch { setError('storageFailed'); }
      finally { setPending(false); }
    });
    if (!started) { setPending(false); setError('workerFailed'); }
  }

  async function exportZip() {
    setExporting(true);
    setError(null);
    try {
      const archive = await exportDataset(samples);
      const link = document.createElement('a');
      link.download = 'chessvision-yolo.zip';
      link.href = URL.createObjectURL(archive);
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch { setError('datasetExportFailed'); }
    finally { setExporting(false); }
  }

  return <div className="dialog-content dataset">
    <p className="help">{t('datasetHelp')}</p>
    {!ready && <p className="notice" role="status">{t('datasetCalibration')}</p>}
    <form onSubmit={e => { e.preventDefault(); collect(); }}>
      <label>{t('fen')}<input value={fen} onChange={e => { setFen(e.target.value); setVerified(false); }} required disabled={pending}/></label>
      <div className="button-row"><button type="button" disabled={pending} onClick={() => { setFen(gameFen); setVerified(false); }}>{t('last')}</button>
        <label className="inline">{t('split')}<select value={split} disabled={pending} onChange={e => setSplit(e.target.value as Split)}>
          {splits.map(item => <option key={item} value={item}>{t(item)}</option>)}</select></label></div>
      <label className="checkbox"><input type="checkbox" checked={verified} disabled={pending} onChange={e => setVerified(e.target.checked)}/>
        {t('datasetAttest')}</label>
      <button className="primary" disabled={!ready || !verified || pending} type="submit">{t(pending ? 'working' : 'annotate')}</button>
    </form>
    {error && <p role="alert" className="notice negative">{t(error)}</p>}
    <div className="button-row">
      <button type="button" onClick={() => void exportZip()} disabled={!samples.length || exporting}>{t(exporting ? 'working' : 'exportYolo')}</button>
      <span className="muted" role="status">{samples.length} · {t('datasetImages')}</span>
    </div>
    {samples.length > 0 && <label>{t('datasetImages')}<select value={selected} onChange={e => { setSelected(e.target.value); setConfirm(false); }}>
      {samples.map(sample => <option value={sample.id} key={sample.id}>
        {new Date(sample.date).toLocaleString()} · {t(sample.split)} · {sample.boxes.length}
      </option>)}</select></label>}
    {current && <>
      <Overlay sample={current} t={t}/>
      <p className="help">{t('datasetReview')}</p>
      <div className="button-row">
        <label className="inline">{t('split')}<select value={current.split} onChange={async e => {
          const updated = { ...current, split: e.target.value as Split };
          try { await saveSample(updated); setSamples(items => items.map(item => item.id === updated.id ? updated : item)); }
          catch { setError('storageFailed'); }
        }}>{splits.map(item => <option key={item} value={item}>{t(item)}</option>)}</select></label>
        {confirm ? <>
          <span>{t('datasetDelete')}</span>
          <button type="button" onClick={async () => {
            try {
              await deleteSample(current.id);
              const remaining = samples.filter(sample => sample.id !== current.id);
              setSamples(remaining);
              setSelected(remaining[0]?.id ?? '');
              setConfirm(false);
            } catch { setError('storageFailed'); }
          }}>{t('delete')}</button>
          <button type="button" onClick={() => setConfirm(false)}>{t('cancel')}</button>
        </> : <button type="button" onClick={() => setConfirm(true)}>{t('delete')}</button>}
      </div>
    </>}
  </div>;
}

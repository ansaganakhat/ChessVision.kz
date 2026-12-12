import { useEffect, useMemo, useState } from 'react';
import { deleteGame, download, exportBackup, importBackup, listGames, newSession, parsePgn, type Session } from './storage';
import type { Key, Translate } from './i18n';

export function GameLibrary({ t, current, onOpen, onDeleteCurrent }: {
  t: Translate; current: Session; onOpen: (session: Session) => void; onDeleteCurrent: () => void;
}) {
  const [games, setGames] = useState<Session[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<Key | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  useEffect(() => { void listGames().then(setGames).catch(() => setError('storageFailed')); }, []);
  const entries = useMemo(() => games.map(session => ({ session, headers: parsePgn(session.pgn).getHeaders() })), [games]);
  const visible = entries.filter(({ session, headers }) => [headers.White, headers.Black, headers.Result, session.pgn]
    .join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  async function importFile(file: File, kind: 'pgn' | 'json') {
    try {
      const input = await file.text();
      if (kind === 'pgn') {
        if (!input.trim()) throw Error('Empty file');
        const game = parsePgn(input);
        onOpen(newSession('manual', game, game.getHeaders().Result !== '*'));
      } else {
        await importBackup(input);
        setGames(await listGames());
      }
      setError(null);
    } catch { setError('importFailed'); }
  }
  function upload(text: Key, kind: 'pgn' | 'json') {
    return <label className="file-label">{t(text)}<input type="file" accept={'.' + kind} onChange={e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) void importFile(file, kind);
    }}/></label>;
  }

  return <div className="dialog-content library">
    <label>{t('search')}<input type="search" value={query} onChange={e => setQuery(e.target.value)}/></label>
    {error && <p role="alert" className="notice negative">{t(error)}</p>}
    <div className="library-list">{visible.map(({ session, headers }) => {
      const w = headers.White && headers.White !== '?' ? headers.White : t('white');
      const b = headers.Black && headers.Black !== '?' ? headers.Black : t('black');
      return <article key={session.id} className="game-entry">
        <div><strong>{w} / {b}</strong><small><time dateTime={session.updated}>{new Date(session.updated).toLocaleString()}</time>
          {' · '}{headers.Result} · {session.records.length} {t('halfMoves')}</small></div>
        {deleting === session.id ? <div className="button-row">
          <span>{t('deleteGame')}</span><button onClick={async () => {
            try {
              await deleteGame(session.id);
              setGames(await listGames());
              setDeleting(null);
              if (current.id === session.id) onDeleteCurrent();
            } catch { setError('storageFailed'); }
          }}>{t('delete')}</button><button onClick={() => setDeleting(null)}>{t('cancel')}</button>
        </div> : <div className="button-row">
          <button onClick={() => onOpen(current.id === session.id ? current : session)}>{t('open')}</button>
          <button onClick={() => download('chessvision.pgn', session.pgn + '\n', 'application/x-chess-pgn')}>{t('exportPgn')}</button>
          <button onClick={() => setDeleting(session.id)}>{t('delete')}</button>
        </div>}
      </article>;
    })}{!visible.length && <p className="help">{t('noMoves')}</p>}</div>
    {upload('importPgn', 'pgn')}
    {upload('restore', 'json')}
    <button onClick={async () => {
      try { download('chessvision-backup.json', JSON.stringify(await exportBackup(), null, 2), 'application/json'); }
      catch { setError('storageFailed'); }
    }}>{t('backup')}</button>
  </div>;
}

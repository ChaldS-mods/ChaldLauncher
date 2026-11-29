import { useEffect } from 'react';
import type { OpFileEntry } from '../../shared/types';
import { useI18n } from '../i18n';
import { useStore } from '../store';
import { formatSize } from '../util';
import { Icon } from './Icon';
import { Modal, ProgressBar } from './ui';

type T = (key: string, vars?: Record<string, string | number>) => string;

function formatSpeed(bytesPerSecond: number, t: T): string {
  return t('download.speed', { v: formatSize(Math.round(bytesPerSecond), t) });
}

function formatEta(seconds: number, t: T): string {
  if (seconds < 60) return t('download.seconds', { n: Math.max(1, Math.round(seconds)) });
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t('time.m', { m: minutes });
  return t('time.hm', { h: Math.floor(minutes / 60), m: minutes % 60 });
}

function formatElapsed(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(rest).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

function FileRow({ file, t }: { file: OpFileEntry; t: T }) {
  const fraction = file.total && file.total > 0 ? Math.min(1, file.done / file.total) : null;
  const percent = fraction !== null ? ` · ${Math.round(fraction * 100)}%` : '';
  return (
    <li className={`dl-file${file.complete ? ' is-complete' : ''}${file.checking ? ' is-checking' : ''}`}>
      <div className="dl-file__head">
        <span className="dl-file__name" title={file.name}>
          {file.complete && <Icon name="check" size={12} />}
          {file.checking && <Icon name="search" size={12} />} {file.name}
        </span>
        <span className="dl-file__size">
          {file.total ? `${formatSize(file.done, t)} / ${formatSize(file.total, t)}${percent}` : formatSize(file.done, t)}
        </span>
      </div>
      <ProgressBar fraction={fraction} />
      <small className="dl-file__purpose">{file.purpose}</small>
    </li>
  );
}

/** The «Подробнее» panel: overall progress of the running operation and the files being downloaded right now. */
export function DownloadDetails() {
  const { t } = useI18n();
  const opId = useStore((s) => s.detailsOpId);
  const op = useStore((s) => (s.detailsOpId ? s.ops[s.detailsOpId] : undefined));
  const files = useStore((s) => (s.detailsOpId ? s.opFiles[s.detailsOpId] : undefined));
  const close = useStore((s) => s.openDetails);

  // the operation is gone (finished and cleaned up): nothing left to show
  useEffect(() => {
    if (opId && !op && !files) close(null);
  }, [opId, op, files, close]);

  if (!opId || (!op && !files)) return null;

  const running = !op || op.status === 'running';
  const fraction = op ? op.fraction : null;
  const bytesKnown = !!files && files.bytesTotal > 0;
  const checking = files?.phase === 'check';
  const checkDone = files?.checkDone ?? 0;
  const checkTotal = files?.checkTotal ?? 0;
  const checkFraction = checkTotal > 0 ? Math.min(1, checkDone / checkTotal) : null;
  const bytesLeft = files ? Math.max(0, files.bytesTotal - files.bytesDone) : 0;
  // The backend calculates the ETA from the average speed of the whole operation; a local
  // bytes/speed division would jump to «1 s» between parallel files.
  const eta = running && !checking ? files?.etaSeconds ?? null : null;

  return (
    <Modal title={t('download.title')} onClose={() => close(null)} wide>
      <div className="dl">
        <section className="dl-total">
          <div className="dl-total__head">
            <strong className="dl-total__label" title={op?.label}>{op?.label ?? t('download.title')}</strong>
            {fraction !== null && <span className="dl-total__pct">{Math.round(fraction * 100)}%</span>}
          </div>
          <ProgressBar fraction={running ? fraction : 1} />
          {checking && (
            <div className="dl-phase">
              <div className="dl-phase__head">
                <span><Icon name="search" size={14} /> {t('download.checking')}</span>
                <strong>{checkDone} / {checkTotal}</strong>
              </div>
              <ProgressBar fraction={checkFraction} />
            </div>
          )}
          {files && (
            <dl className="dl-stats">
              <div>
                <dt>{t('download.files')}</dt>
                <dd>{files.filesDone} / {files.filesTotal}</dd>
              </div>
              {checking ? (
                <div>
                  <dt>{t('download.checked')}</dt>
                  <dd>{checkDone} / {checkTotal}</dd>
                </div>
              ) : (
                <div>
                  <dt>{t('download.filesLeft')}</dt>
                  <dd>{files.filesLeft}</dd>
                </div>
              )}
              {bytesKnown && (
                <div>
                  <dt>{t('download.size')}</dt>
                  <dd>{formatSize(files.bytesDone, t)} / {formatSize(files.bytesTotal, t)}</dd>
                </div>
              )}
              {bytesKnown && !checking && (
                <div>
                  <dt>{t('download.bytesLeft')}</dt>
                  <dd>{formatSize(bytesLeft, t)}</dd>
                </div>
              )}
              {!checking && (
                <div>
                  <dt>{t('download.speedLabel')}</dt>
                  <dd>{running && files.speed > 0 ? formatSpeed(files.speed, t) : '—'}</dd>
                </div>
              )}
              {!checking && (
                <div>
                  <dt>{t('download.eta')}</dt>
                  <dd>{eta !== null ? formatEta(eta, t) : '—'}</dd>
                </div>
              )}
              <div>
                <dt>{t('download.elapsed')}</dt>
                <dd>{formatElapsed(files.elapsedSeconds ?? 0)}</dd>
              </div>
              <div>
                <dt>{t('download.threads')}</dt>
                <dd>{files.threads ?? '—'}</dd>
              </div>
            </dl>
          )}
          {op?.status === 'error' && op.message && <p className="dl-error">{op.message}</p>}
        </section>

        <section className="dl-list">
          <h3>
            <Icon name={checking ? 'search' : 'download'} size={16} /> {checking ? t('download.checkFiles') : t('download.current')}
            {files && files.active.length > 0 && <span className="dl-list__count">{files.active.length}</span>}
          </h3>
          {files && files.active.length > 0 ? (
            <ul className="dl-files">
              {files.active.map((file) => <FileRow key={file.id} file={file} t={t} />)}
            </ul>
          ) : (
            <p className="dl-empty">{running ? (checking ? t('download.checking') : t('download.waiting')) : t('download.finished')}</p>
          )}
        </section>
      </div>
    </Modal>
  );
}

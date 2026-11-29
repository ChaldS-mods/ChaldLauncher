import { useState } from 'react';
import type { ChaldPackSummary } from '../../shared/types';
import { call, errMsg } from '../api';
import { useI18n } from '../i18n';
import { useStore } from '../store';
import { formatSize } from '../util';
import { Icon } from './Icon';
import { Modal } from './ui';

/** Imports a local Modrinth modpack (.mrpack) as a new instance. */
export function ImportMrpackButton() {
  const toast = useStore((s) => s.toast);
  const { t } = useI18n();
  const [picked, setPicked] = useState<{ token: string; summary: ChaldPackSummary } | null>(null);
  const [busy, setBusy] = useState(false);

  const pick = async () => {
    setBusy(true);
    try {
      const r = await call('mrpack:inspect');
      if (r) setPicked(r);
    } catch (e) {
      toast('error', errMsg(e));
    }
    setBusy(false);
  };

  const confirm = async () => {
    if (!picked) return;
    setBusy(true);
    try {
      await call('mrpack:import', { token: picked.token });
      toast('info', picked.summary.name);
      setPicked(null);
    } catch (e) {
      toast('error', errMsg(e));
    }
    setBusy(false);
  };

  const s = picked?.summary;
  return (
    <>
      <button className="btn btn--outline" disabled={busy} onClick={() => void pick()} title={t('pack.mrpackButton')}>
        <Icon name="download" size={18} /> {t('pack.mrpackButton')}
      </button>
      {picked && s && (
        <Modal
          title={t('pack.mrpackTitle')}
          onClose={() => setPicked(null)}
          footer={
            <>
              <button className="btn" onClick={() => setPicked(null)}>{t('action.cancel')}</button>
              <button className="btn btn--primary" disabled={busy} onClick={() => void confirm()}>
                {t('pack.import')}
              </button>
            </>
          }
        >
          <p>
            <strong>«{s.name}»</strong>
            {s.description ? <span className="muted"> · {s.description}</span> : null}
          </p>
          <p className="muted">
            Minecraft {s.mcVersion} ·{' '}
            {s.loader.type === 'vanilla' ? 'Vanilla' : `${s.loader.type} ${s.loader.version}`}
          </p>
          <p className="muted">{t('pack.downloads', { n: s.downloads })}</p>
          <p className="muted">{t('pack.overrides', { n: s.overrideFiles, size: formatSize(s.overrideBytes) })}</p>
          <p className="notice">
            <Icon name="alert" size={16} /> {t('pack.importWarn')}
          </p>
        </Modal>
      )}
    </>
  );
}

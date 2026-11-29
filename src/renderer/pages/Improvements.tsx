import { useCallback, useEffect, useState } from 'react';
import { call, errMsg } from '../api';
import { Icon } from '../components/Icon';
import { Empty, Select } from '../components/ui';
import { useI18n } from '../i18n';
import { useStore } from '../store';

/** Что умеет карточка «Буст ФПС» на выбранном инстансе: игра при этом не запускается. */
function FpsBoostCard({ id }: { id: string }) {
  const { t } = useI18n();
  const toast = useStore((s) => s.toast);
  const [applied, setApplied] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try { setApplied((await call('improve:fpsStatus', { id })).applied); } catch { setApplied(false); }
  }, [id]);
  useEffect(() => { void refresh(); }, [refresh]);

  const apply = async () => {
    setBusy(true);
    try {
      const r = await call('improve:fpsApply', { id });
      toast('ok', r.changed > 0 ? t('improve.fps.done', { n: r.changed }) : t('improve.fps.nothing'));
    } catch (e) { toast('error', errMsg(e)); } finally { setBusy(false); void refresh(); }
  };
  const revert = async () => {
    setBusy(true);
    try { await call('improve:fpsRevert', { id }); toast('ok', t('improve.fps.reverted')); } catch (e) { toast('error', errMsg(e)); } finally { setBusy(false); void refresh(); }
  };

  return (
    <section className="pcard pcard--wide improve-card">
      <h3>
        <Icon name="bolt" size={16} /> {t('improve.fps.title')}
        {applied && <span className="badge">{t('improve.fps.applied')}</span>}
      </h3>
      <p className="muted">{t('improve.fps.desc')}</p>
      <p className="faint">{t('improve.fps.note')}</p>
      <div className="row">
        <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void apply()}>
          <Icon name="bolt" size={14} /> {t('improve.fps.apply')}
        </button>
        {applied && (
          <button type="button" className="btn" disabled={busy} onClick={() => void revert()}>
            <Icon name="refresh" size={14} /> {t('improve.fps.revert')}
          </button>
        )}
      </div>
    </section>
  );
}

export function ImprovementsPage() {
  const { t } = useI18n();
  const instances = useStore((s) => s.instances);
  const selectedId = useStore((s) => s.selectedId);
  const select = useStore((s) => s.select);
  const id = selectedId && instances.some((i) => i.id === selectedId) ? selectedId : instances[0]?.id ?? null;

  return (
    <div className="page">
      <header className="page-head">
        <div className="page-head__title"><Icon name="bolt" size={40} /><div><h1>{t('improve.title')}</h1><p>{t('improve.subtitle')}</p></div></div>
        {id && (
          <Select className="input input--auto" aria-label={t('improve.instance')} value={id} onChange={(e) => select(e.target.value)}>
            {instances.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
                {i.running ? ` (${t('status.running')})` : ''}
              </option>
            ))}
          </Select>
        )}
      </header>

      {!id ? (
        <Empty icon="bolt" title={t('improve.noInstanceTitle')} text={t('improve.noInstance')} />
      ) : (
        <div className="improve-grid">
          <FpsBoostCard key={id} id={id} />
        </div>
      )}
    </div>
  );
}

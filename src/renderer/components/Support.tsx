import { call } from '../api';
import { useI18n } from '../i18n';
import { Icon } from './Icon';

/** Cloudtips page used to support ChaldLauncher development. */
export const SUPPORT_URL = 'https://pay.cloudtips.ru/p/ef457d26';

/** «Support us» button. Opens the link through the host so it works in Electron and Tauri alike. */
export function SupportButton({ block = false, className = '' }: { block?: boolean; className?: string }) {
  const { t } = useI18n();
  const open = (): void => {
    void call('system:openExternal', { url: SUPPORT_URL }).catch(() => {
      // Plain browser build (no host bridge): fall back to the browser's own handler.
      window.open(SUPPORT_URL, '_blank', 'noopener,noreferrer');
    });
  };
  return (
    <a
      className={`btn btn--discord btn--support${block ? ' btn--block' : ''} ${className}`.trim()}
      href={SUPPORT_URL}
      target="_blank"
      rel="noopener noreferrer"
      title={t('support.button')}
      onClick={(e) => {
        e.preventDefault();
        open();
      }}
    >
      <span className="btn--discord__icon"><Icon name="heart" size={18} /></span>
      <span>{t('support.button')}</span>
    </a>
  );
}

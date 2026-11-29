import { useI18n } from '../i18n';
import { useStore } from '../store';
import { Icon } from './Icon';

/** The same «Подробнее» shortcut as in the status bar, reusable under any local progress. */
export function DownloadDetailsButton({ opId, className = '' }: { opId?: string | null; className?: string }) {
  const { t } = useI18n();
  const hasOp = useStore((s) => !!opId && !!s.ops[opId]);
  const hasFiles = useStore((s) => !!opId && !!s.opFiles[opId]);
  const openDetails = useStore((s) => s.openDetails);

  if (!opId || (!hasOp && !hasFiles)) return null;
  return (
    <button
      type="button"
      className={`dl-more${className ? ` ${className}` : ''}`}
      onClick={() => openDetails(opId)}
    >
      <Icon name="dots" size={13} /> {t('download.more')}
    </button>
  );
}

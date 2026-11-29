import type { InstanceView } from '../../shared/types';
import { useI18n } from '../i18n';
import { kindLabel, loaderText, stateText } from '../util';
import { Icon } from './Icon';
import { Cover, Menu } from './ui';
import { instanceMenuItems, type InstanceDialog } from './InstanceMenu';

export function InstanceCard({
  inst,
  selected,
  onSelect,
  openDialog,
  sortable = false,
  dragging = false,
  drop = null,
}: {
  inst: InstanceView;
  selected: boolean;
  onSelect: () => void;
  openDialog: (d: InstanceDialog) => void;
  /** drag & drop is disabled while the list is filtered, where the visual order is only a subset */
  sortable?: boolean;
  dragging?: boolean;
  drop?: 'before' | 'after' | null;
}) {
  const { t } = useI18n();
  return (
    <div
      className={`icard${selected ? ' is-selected' : ''}${inst.pinned ? ' is-pinned' : ''}${dragging ? ' is-dragging' : ''}${drop ? ` is-drop-${drop}` : ''}`}
      data-instance-id={inst.id}
      draggable={sortable}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      <Cover inst={inst} className="cover--card" />
      <div className="icard__body">
        <div className="icard__top">
          <div className="grow">
            <h3 className="icard__name">{inst.name}</h3>
            <p className="icard__desc">{inst.description || '\u00a0'}</p>
          </div>
          {inst.pinned && <span className="icard__pin" title={t('instances.pinned')} aria-label={t('instances.pinned')}><Icon name="pin" size={16} /></span>}
          <span className={`badge${inst.kind === 'modded' ? '' : ' badge--plain'}`}>{kindLabel(inst.kind, t)}</span>
          <Menu items={instanceMenuItems(inst, openDialog)} />
        </div>
        <div className="icard__meta">
          <span>
            <Icon name="cube" size={16} /> {inst.mcVersion}
          </span>
          <span>
            <Icon name="layers" size={16} /> {loaderText(inst)}
          </span>
          {inst.loader.type !== 'vanilla' && (
            <span>
              <Icon name="puzzle" size={16} /> {inst.modCount}
            </span>
          )}
          <span className={`icard__state is-${inst.running ? 'running' : inst.state}`}>
            {inst.running ? t('status.running') : stateText(inst.state, t)}
          </span>
        </div>
      </div>
    </div>
  );
}

import { useState, type DragEvent } from 'react';
import {
  DEFAULT_HOME_BOTTOM_TILES,
  DEFAULT_HOME_RAIL_TILES,
  DEFAULT_HOME_SIDE_ORDER,
  moveHomeSide,
  moveHomeTile,
  type HomeSideId,
  type HomeTileId,
} from '../../shared/home';
import { useI18n } from '../i18n';
import { Icon } from './Icon';

export interface HomeLayoutValue {
  rail: HomeTileId[];
  bottom: HomeTileId[];
  sideOrder: HomeSideId[];
}

interface Props {
  value: HomeLayoutValue;
  onChange: (next: HomeLayoutValue) => void;
}

type TileZone = 'rail' | 'bottom';

const TILE_META: Record<HomeTileId, { labelKey: string; icon: string }> = {
  wardrobe: { labelKey: 'nav.wardrobe', icon: 'shirt' },
  friends: { labelKey: 'nav.friends', icon: 'user' },
  mods: { labelKey: 'nav.mods', icon: 'puzzle' },
  modrinth: { labelKey: 'nav.modrinth', icon: 'download' },
  ai: { labelKey: 'nav.ai', icon: 'send' },
  support: { labelKey: 'nav.support', icon: 'heart' },
};

const SIDE_META: Record<HomeSideId, { labelKey: string; icon: string }> = {
  recent: { labelKey: 'home.recent', icon: 'clock' },
  sections: { labelKey: 'home.sections', icon: 'grid' },
  status: { labelKey: 'settings.homeLayoutStatus', icon: 'shield' },
};

const sameOrder = <T extends string>(a: T[], b: readonly T[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Visual drag-and-drop editor for the new-design home screen: rail/bottom tiles and right-column cards. */
export function HomeLayoutEditor({ value, onChange }: Props) {
  const { t } = useI18n();
  const [dragTile, setDragTile] = useState<HomeTileId | null>(null);
  const [dragSide, setDragSide] = useState<HomeSideId | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const setTiles = (zone: TileZone, id: HomeTileId, index?: number) => {
    const next = moveHomeTile({ rail: value.rail, bottom: value.bottom }, id, zone, index);
    onChange({ ...value, ...next });
  };
  const setSide = (id: HomeSideId, index?: number) => {
    onChange({ ...value, sideOrder: moveHomeSide(value.sideOrder, id, index) });
  };
  const reset = () => onChange({
    rail: [...DEFAULT_HOME_RAIL_TILES],
    bottom: [...DEFAULT_HOME_BOTTOM_TILES],
    sideOrder: [...DEFAULT_HOME_SIDE_ORDER],
  });

  const startTile = (e: DragEvent, id: HomeTileId) => {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', id);
    setDragTile(id);
    setDragSide(null);
  };
  const startSide = (e: DragEvent, id: HomeSideId) => {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', id);
    setDragSide(id);
    setDragTile(null);
  };
  const endDrag = () => { setDragTile(null); setDragSide(null); setOver(null); };

  const dropTile = (e: DragEvent, zone: TileZone, index?: number) => {
    e.preventDefault();
    e.stopPropagation();
    const id = dragTile ?? (e.dataTransfer.getData('text/plain') as HomeTileId);
    if (id && TILE_META[id]) setTiles(zone, id, index);
    endDrag();
  };
  const dropSide = (e: DragEvent, index?: number) => {
    e.preventDefault();
    e.stopPropagation();
    const id = dragSide ?? (e.dataTransfer.getData('text/plain') as HomeSideId);
    if (id && SIDE_META[id]) setSide(id, index);
    endDrag();
  };

  const tileCard = (id: HomeTileId, zone: TileZone, index: number, list: HomeTileId[]) => {
    const meta = TILE_META[id];
    const otherZone: TileZone = zone === 'rail' ? 'bottom' : 'rail';
    return (
      <div
        key={id}
        className={`home-editor__tile${dragTile === id ? ' is-dragging' : ''}${over === `${zone}:${id}` ? ' is-over' : ''}`}
        draggable
        onDragStart={(e) => startTile(e, id)}
        onDragEnd={endDrag}
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(`${zone}:${id}`); }}
        onDrop={(e) => dropTile(e, zone, index)}
      >
        <span className="home-editor__grip" aria-hidden="true"><Icon name="grip" size={14} /></span>
        <span className="home-editor__tileIcon"><Icon name={meta.icon} size={16} /></span>
        <span className="home-editor__tileLabel">{t(meta.labelKey)}</span>
        <span className="home-editor__tileActions">
          <button
            type="button"
            className="icon-btn home-editor__btn"
            disabled={index === 0}
            aria-label={t('settings.homeLayoutMoveUp')}
            title={t('settings.homeLayoutMoveUp')}
            onClick={() => setTiles(zone, id, index - 1)}
          >
            <Icon name="up" size={13} />
          </button>
          <button
            type="button"
            className="icon-btn home-editor__btn"
            disabled={index === list.length - 1}
            aria-label={t('settings.homeLayoutMoveDown')}
            title={t('settings.homeLayoutMoveDown')}
            onClick={() => setTiles(zone, id, index + 1)}
          >
            <Icon name="down" size={13} />
          </button>
          <button
            type="button"
            className="icon-btn home-editor__btn"
            aria-label={t(otherZone === 'rail' ? 'settings.homeLayoutToRail' : 'settings.homeLayoutToBottom')}
            title={t(otherZone === 'rail' ? 'settings.homeLayoutToRail' : 'settings.homeLayoutToBottom')}
            onClick={() => setTiles(otherZone, id)}
          >
            <span style={{ display: 'inline-flex', transform: otherZone === 'rail' ? 'rotate(180deg)' : undefined }}>
              <Icon name="chevron" size={13} />
            </span>
          </button>
        </span>
      </div>
    );
  };

  const sideCard = (id: HomeSideId, index: number) => {
    const meta = SIDE_META[id];
    return (
      <div
        key={id}
        className={`home-editor__sideCard${dragSide === id ? ' is-dragging' : ''}${over === `side:${id}` ? ' is-over' : ''}`}
        draggable
        onDragStart={(e) => startSide(e, id)}
        onDragEnd={endDrag}
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(`side:${id}`); }}
        onDrop={(e) => dropSide(e, index)}
      >
        <span className="home-editor__grip" aria-hidden="true"><Icon name="grip" size={14} /></span>
        <span className="home-editor__sideIcon"><Icon name={meta.icon} size={15} /></span>
        <span className="home-editor__sideLabel">{t(meta.labelKey)}</span>
        <span className="home-editor__tileActions">
          <button
            type="button"
            className="icon-btn home-editor__btn"
            disabled={index === 0}
            aria-label={t('settings.homeLayoutMoveUp')}
            title={t('settings.homeLayoutMoveUp')}
            onClick={() => setSide(id, index - 1)}
          >
            <Icon name="up" size={13} />
          </button>
          <button
            type="button"
            className="icon-btn home-editor__btn"
            disabled={index === value.sideOrder.length - 1}
            aria-label={t('settings.homeLayoutMoveDown')}
            title={t('settings.homeLayoutMoveDown')}
            onClick={() => setSide(id, index + 1)}
          >
            <Icon name="down" size={13} />
          </button>
        </span>
      </div>
    );
  };

  const isDefault = sameOrder(value.rail, DEFAULT_HOME_RAIL_TILES)
    && sameOrder(value.bottom, DEFAULT_HOME_BOTTOM_TILES)
    && sameOrder(value.sideOrder, DEFAULT_HOME_SIDE_ORDER);

  return (
    <div className="home-editor" role="group" aria-label={t('settings.homeLayout')}>
      <div className="home-editor__top">
        <div className="home-editor__zone home-editor__zone--rail">
          <span className="home-editor__label">{t('settings.homeLayoutRail')}</span>
          <div
            className={`home-editor__drop${over === 'rail' ? ' is-over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setOver('rail'); }}
            onDragLeave={() => setOver((cur) => (cur === 'rail' ? null : cur))}
            onDrop={(e) => dropTile(e, 'rail')}
          >
            {value.rail.map((id, i) => tileCard(id, 'rail', i, value.rail))}
            {value.rail.length === 0 && <span className="home-editor__empty">{t('settings.homeLayoutEmpty')}</span>}
          </div>
        </div>

        <div className="home-editor__hero" aria-hidden="true">
          <span className="home-editor__heroDoll"><Icon name="user" size={40} /></span>
          <span className="home-editor__heroLabel">{t('settings.homeLayoutHero')}</span>
        </div>

        <div className="home-editor__zone home-editor__zone--side">
          <span className="home-editor__label">{t('settings.homeLayoutSide')}</span>
          <div
            className={`home-editor__sideList${over === 'side' ? ' is-over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setOver('side'); }}
            onDragLeave={() => setOver((cur) => (cur === 'side' ? null : cur))}
            onDrop={(e) => dropSide(e)}
          >
            {value.sideOrder.map((id, i) => sideCard(id, i))}
          </div>
        </div>
      </div>

      <div className="home-editor__zone home-editor__zone--bottom">
        <span className="home-editor__label">{t('settings.homeLayoutBottom')}</span>
        <div
          className={`home-editor__drop home-editor__drop--bottom${over === 'bottom' ? ' is-over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setOver('bottom'); }}
          onDragLeave={() => setOver((cur) => (cur === 'bottom' ? null : cur))}
          onDrop={(e) => dropTile(e, 'bottom')}
        >
          {value.bottom.map((id, i) => tileCard(id, 'bottom', i, value.bottom))}
          {value.bottom.length === 0 && <span className="home-editor__empty">{t('settings.homeLayoutEmpty')}</span>}
        </div>
        <div className="home-editor__dock" aria-hidden="true">
          <span className="home-editor__dockPick">{t('settings.homeLayoutDock')}</span>
          <span className="home-editor__dockPlay"><Icon name="play" size={14} /></span>
        </div>
      </div>

      <div className="row">
        <span className="faint">{t('settings.homeLayoutHint')}</span>
        <button type="button" className="btn btn--sm" disabled={isDefault} onClick={reset}>
          <Icon name="refresh" size={14} /> {t('settings.homeLayoutReset')}
        </button>
      </div>
    </div>
  );
}

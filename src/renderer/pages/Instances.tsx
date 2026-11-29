import { useMemo, useState, type DragEvent, type ReactNode } from 'react';
import type { InstanceKind } from '../../shared/types';
import { ImportPackButton } from '../components/ChaldPackDialogs';
import { ImportMrpackButton } from '../components/MrpackDialogs';
import { Icon } from '../components/Icon';
import { InstanceCard } from '../components/InstanceCard';
import { InstanceDialogs, type InstanceDialog } from '../components/InstanceMenu';
import { InstancePanel } from '../components/InstancePanel';
import { Empty, Skeleton } from '../components/ui';
import { useI18n } from '../i18n';
import { useStore } from '../store';

type Tab = 'all' | InstanceKind | 'chaldi';

export function InstancesPage() {
  const instances = useStore((s) => s.instances);
  const loaded = useStore((s) => s.instancesLoaded);
  const selectedId = useStore((s) => s.selectedId);
  const select = useStore((s) => s.select);
  const openWizard = useStore((s) => s.openWizard);
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const [dialog, setDialog] = useState<InstanceDialog>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null);

  // Старые сборки, созданные до появления поля source, всё ещё видны в истории чата.
  const chaldiIds = useMemo(() => {
    const ids = new Set<string>();
    try {
      const raw = localStorage.getItem('chald.ai.sessions.v1');
      const sessions = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(sessions)) return ids;
      for (const session of sessions) {
        const bubbles = (session as { bubbles?: unknown }).bubbles;
        if (!Array.isArray(bubbles)) continue;
        for (const bubble of bubbles) {
          const item = bubble as { kind?: unknown; card?: unknown };
          if (item.kind !== 'modPlan' || !item.card || typeof item.card !== 'object') continue;
          const id = (item.card as { instanceId?: unknown }).instanceId;
          if (typeof id === 'string' && id) ids.add(id);
        }
      }
    } catch { /* история чата недоступна — используем только помеченные инстансы */ }
    return ids;
  }, []);

  const tabs: { id: Tab; label: string }[] = [
    { id: 'all', label: t('home.allInstances') },
    { id: 'official', label: t('kind.official') },
    { id: 'modded', label: t('kind.modded') },
    { id: 'custom', label: t('kind.custom') },
    { id: 'chaldi', label: t('instances.tabChaldi') },
  ];

  const counts = useMemo(() => {
    const c: Record<Tab, number> = { all: instances.length, official: 0, modded: 0, custom: 0, chaldi: 0 };
    for (const i of instances) {
      c[i.kind] += 1;
      if (i.source === 'chaldi' || chaldiIds.has(i.id)) c.chaldi += 1;
    }
    return c;
  }, [instances, chaldiIds]);
  const q = query.trim().toLowerCase();
  const list = instances.filter(
    (i) => (tab === 'all' || (tab === 'chaldi' ? i.source === 'chaldi' || chaldiIds.has(i.id) : i.kind === tab))
      && (!q || `${i.name} ${i.description} ${i.mcVersion}`.toLowerCase().includes(q)),
  );
  const selected = instances.find((i) => i.id === selectedId) ?? null;
  // Reordering a filtered subset would be confusing: the saved order is the full list.
  const sortable = !q && tab === 'all' && instances.length > 1;
  const pinnedDivider = list.findIndex((i) => i.pinned);

  const cardOf = (e: DragEvent): HTMLElement | null =>
    (e.target as HTMLElement).closest('[data-instance-id]');

  const onDragStart = (e: DragEvent<HTMLDivElement>) => {
    const id = cardOf(e)?.dataset.instanceId;
    if (!id) return;
    e.dataTransfer.setData('text/chald-instance', id);
    e.dataTransfer.effectAllowed = 'move';
    setDragId(id);
  };
  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!dragId) return;
    const card = cardOf(e);
    const id = card?.dataset.instanceId;
    if (!card || !id || id === dragId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const rect = card.getBoundingClientRect();
    const after = e.clientY > rect.top + rect.height / 2;
    if (drop?.id !== id || drop.after !== after) setDrop({ id, after });
  };
  const onDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/chald-instance') || dragId;
    if (id && drop && id !== drop.id) void useStore.getState().moveInstance(id, drop.id, drop.after);
    setDragId(null);
    setDrop(null);
  };
  const endDrag = () => { setDragId(null); setDrop(null); };

  const cards: ReactNode[] = [];
  list.forEach((i, index) => {
    if (sortable && index === pinnedDivider) {
      cards.push(<div key="pinned-divider" className="icards__divider"><Icon name="pin" size={14} /> {t('instances.pinned')}</div>);
    }
    cards.push(
      <InstanceCard
        key={i.id}
        inst={i}
        selected={i.id === selectedId}
        onSelect={() => select(i.id)}
        openDialog={setDialog}
        sortable={sortable}
        dragging={dragId === i.id}
        drop={drop?.id === i.id ? (drop.after ? 'after' : 'before') : null}
      />,
    );
  });

  return (
    <div className="split">
      <section className="split__main">
        <header className="page-head">
          <div className="page-head__title">
            <Icon name="cube" size={40} />
            <div>
              <h1>{t('instances.title')}</h1>
              <p>{t('nav.instances')}</p>
            </div>
          </div>
          <div className="search grow">
            <Icon name="search" size={18} />
            <input
              className="input"
              type="search"
              placeholder={t('instances.search')}
              aria-label={t('instances.search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <ImportPackButton />
          <ImportMrpackButton />
          <button className="btn btn--outline" onClick={() => openWizard()}>
            <Icon name="plus" size={18} /> {t('instances.create')}
          </button>
        </header>

        <div className="tabs" role="tablist">
          {tabs.map((tb) => (
            <button
              key={tb.id}
              role="tab"
              aria-selected={tab === tb.id}
              className={`tab${tab === tb.id ? ' is-on' : ''}`}
              onClick={() => setTab(tb.id)}
            >
              {tb.label} ({counts[tb.id]})
            </button>
          ))}
        </div>

        {!loaded ? (
          <Skeleton rows={4} />
        ) : instances.length === 0 ? (
          <Empty
            icon="cube"
            title={t('home.noInstances')}
            text={t('home.noInstancesHint')}
            action={
              <button className="btn btn--primary" onClick={() => openWizard()}>
                <Icon name="plus" size={18} /> {t('instances.create')}
              </button>
            }
          />
        ) : list.length === 0 ? (
          <Empty
            icon="search"
            title={t('modrinth.none')}
            text={q ? query : t('instances.emptyHint')}
            action={q ? <button className="btn" onClick={() => setQuery('')}>{t('action.clear')}</button> : undefined}
          />
        ) : (
          <>
            {sortable && <p className="icards__hint"><Icon name="grip" size={14} /> {t('instances.reorderHint')}</p>}
            <div
              className="icards"
              onDragStart={sortable ? onDragStart : undefined}
              onDragOver={sortable ? onDragOver : undefined}
              onDragLeave={sortable ? onDragLeave : undefined}
              onDrop={sortable ? onDrop : undefined}
              onDragEnd={sortable ? endDrag : undefined}
            >
              {cards}
            </div>
          </>
        )}
      </section>

      {selected ? (
        <InstancePanel inst={selected} openDialog={setDialog} />
      ) : loaded && instances.length > 0 ? (
        <aside className="panel panel--empty">
          <Empty icon="cube" title={t('instances.select')} text={t('instances.notSelected')} />
        </aside>
      ) : null}

      <InstanceDialogs dialog={dialog} close={() => setDialog(null)} />
    </div>
  );
}

import { Children, createContext, isValidElement, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyEvent, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { InstanceView } from '../../shared/types';
import { useI18n } from '../i18n';
import { COVER_COLORS } from '../util';
import { Icon } from './Icon';

/** Allows footer buttons (e.g. Cancel) to trigger the same animated close as overlay / Esc / X. */
const ModalCloseContext = createContext<(() => void) | null>(null);

export function Modal({ title, onClose, children, footer, wide, className = '' }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; className?: string }) {
  const { t } = useI18n();
  const [leaving, setLeaving] = useState(false);
  const closing = useRef(false);

  const requestClose = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    setLeaving(true);
  }, []);

  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && requestClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [requestClose]);

  // After the exit animation ends, call the real onClose to unmount.
  useEffect(() => {
    if (!leaving) return;
    const tmr = window.setTimeout(() => onClose(), 200);
    return () => window.clearTimeout(tmr);
  }, [leaving, onClose]);

  return (
    <ModalCloseContext.Provider value={requestClose}>
      <div
        className={`overlay${leaving ? ' is-leaving' : ''}`}
        onMouseDown={(e) => e.target === e.currentTarget && requestClose()}
      >
        <div
          className={`modal${wide ? ' modal--wide' : ''}${className ? ` ${className}` : ''}${leaving ? ' is-leaving' : ''}`}
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <header className="modal__head">
            <h2>{title}</h2>
            <button className="icon-btn" onClick={requestClose} aria-label={t('action.close')}><Icon name="x" /></button>
          </header>
          <div className="modal__body">{children}</div>
          {footer && <footer className="modal__foot">{footer}</footer>}
        </div>
      </div>
    </ModalCloseContext.Provider>
  );
}

export function ConfirmModal(p: { title: string; children: ReactNode; confirmLabel: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Modal
      title={p.title}
      onClose={p.onClose}
      footer={
        <ConfirmModalFooter
          cancelLabel={t('action.cancel')}
          confirmLabel={p.confirmLabel}
          danger={p.danger}
          busy={p.busy}
          onConfirm={p.onConfirm}
        />
      }
    >
      {p.children}
    </Modal>
  );
}

function ConfirmModalFooter(p: {
  cancelLabel: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
}) {
  const requestClose = useContext(ModalCloseContext);
  return (
    <>
      <button type="button" className="btn" onClick={() => requestClose?.()}>{p.cancelLabel}</button>
      <button type="button" className={`btn ${p.danger ? 'btn--danger' : 'btn--primary'}`} onClick={p.onConfirm} disabled={p.busy}>{p.confirmLabel}</button>
    </>
  );
}

export interface MenuItem { label: string; icon: string; onClick: () => void; danger?: boolean; disabled?: boolean }

export function Menu({ items }: { items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxH: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const { t } = useI18n();

  // The menu is rendered in a portal with fixed positioning: instance cards live in
  // scrollable panels (home flyouts, the instance list) that would otherwise clip it.
  const place = useCallback(() => {
    const btn = buttonRef.current;
    const list = listRef.current;
    if (!btn || !list) return;
    const r = btn.getBoundingClientRect();
    const margin = 8;
    const gap = 4;
    const width = Math.max(210, list.offsetWidth);
    const height = Math.min(items.length * 36 + 16, 480);
    const below = window.innerHeight - r.bottom - margin;
    const above = r.top - margin;
    const up = below < height + gap && above > below;
    const maxH = Math.max(120, Math.min(480, (up ? above : below) - gap));
    const maxLeft = Math.max(margin, window.innerWidth - width - margin);
    const left = Math.min(Math.max(margin, r.right - width), maxLeft);
    setPos(up
      ? { left, bottom: window.innerHeight - r.top + gap, maxH }
      : { left, top: r.bottom + gap, maxH });
  }, [items.length]);

  useLayoutEffect(() => { if (open) place(); }, [open, place]);

  useEffect(() => {
    if (!open) { setPos(null); return; }
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || listRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, place]);

  return (
    <div className="menu" ref={ref}>
      <button
        ref={buttonRef}
        className="icon-btn"
        aria-label={t('action.edit')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
      ><Icon name="dots" /></button>
      {open && createPortal(
        <ul
          ref={listRef}
          className="menu__list menu__list--fixed"
          role="menu"
          style={pos
            ? { left: pos.left, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxH }
            : { left: 0, top: 0, visibility: 'hidden' }}
        >
          {items.map((it) => (
            <li key={it.label}>
              <button role="menuitem" className={it.danger ? 'is-danger' : ''} disabled={it.disabled} onClick={(e) => { e.stopPropagation(); setOpen(false); it.onClick(); }}>
                <Icon name={it.icon} size={16} /> {it.label}
              </button>
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </div>
  );
}

export function Cover({ inst, className = '' }: { inst: Pick<InstanceView, 'coverDataUrl' | 'coverColor'>; className?: string }) {
  if (inst.coverDataUrl) return <div className={`cover ${className}`}><img src={inst.coverDataUrl} alt="" /></div>;
  const [a, b] = COVER_COLORS[inst.coverColor % COVER_COLORS.length]!;
  return (
    <div className={`cover cover--gen ${className}`} style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}>
      <svg viewBox="0 0 48 48" fill="none" stroke="rgba(255,255,255,.55)" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
        <path d="M24 6l15 8.5v17L24 40 9 31.5v-17L24 6zM24 23l15-8.5M24 23L9 14.5M24 23v17" />
      </svg>
    </div>
  );
}

export function ProgressBar({ fraction }: { fraction: number | null }) {
  return (
    <div className={`progress${fraction === null ? ' progress--indeterminate' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={fraction === null ? undefined : Math.round(fraction * 100)}>
      <div className="progress__bar" style={fraction === null ? undefined : { width: `${Math.round(fraction * 100)}%` }} />
    </div>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | null; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field__label">{label}</span>
      {children}
      {error ? <span className="field__error">{error}</span> : hint ? <span className="field__hint">{hint}</span> : null}
    </label>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`switch${checked ? ' is-on' : ''}`} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

export function Empty({ icon, title, text, action }: { icon: string; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty__icon"><Icon name={icon} size={34} /></div>
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return <div className="skeletons">{Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" />)}</div>;
}


// ── Select: замена нативного <select> (нативный список в WebView выглядит чужеродно и глючит) ──
function nodeText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join('');
  if (isValidElement(node)) return nodeText((node.props as { children?: ReactNode }).children);
  return '';
}

interface SelectOption { value: string; label: string; disabled: boolean }

function collectOptions(children: ReactNode, out: SelectOption[] = []): SelectOption[] {
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    const el = child as ReactElement<{ value?: string | number; disabled?: boolean; children?: ReactNode }>;
    if (el.type === 'option') {
      const label = nodeText(el.props.children);
      out.push({ value: el.props.value !== undefined ? String(el.props.value) : label, label, disabled: !!el.props.disabled });
    } else if (el.props.children) {
      collectOptions(el.props.children, out);
    }
  });
  return out;
}

export interface SelectProps {
  value: string | number;
  onChange: (e: { target: { value: string } }) => void;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
}

export function Select({ value, onChange, children, className = '', disabled, id, 'aria-label': ariaLabel }: SelectProps) {
  const options = collectOptions(children);
  const current = String(value ?? '');
  const selected = options.find((o) => o.value === current);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxH: number; up: boolean } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  const place = useCallback(() => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const up = below < 180 && above > below;
    setPos({ left: r.left, top: up ? r.top - 6 : r.bottom + 6, width: r.width, maxH: Math.max(120, Math.min(320, up ? above : below)), up });
  }, []);

  useLayoutEffect(() => { if (open) place(); }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || listRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onMove = (e: Event) => { if (!listRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open]);

  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const openList = () => {
    if (disabled) return;
    const i = options.findIndex((o) => o.value === current);
    setActive(i >= 0 ? i : Math.max(0, options.findIndex((o) => !o.disabled)));
    setOpen(true);
  };
  const choose = (o: SelectOption) => {
    if (o.disabled) return;
    setOpen(false);
    btnRef.current?.focus();
    if (o.value !== current) onChange({ target: { value: o.value } });
  };
  const step = (dir: 1 | -1) => {
    let i = active;
    for (let n = 0; n < options.length; n++) {
      i = (i + dir + options.length) % options.length;
      if (!options[i]?.disabled) break;
    }
    setActive(i);
  };
  const onKey = (e: ReactKeyEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); openList(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(options.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const o = options[active]; if (o) choose(o); }
    else if (e.key === 'Tab') setOpen(false);
  };

  return (
    <>
      <button
        ref={btnRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        disabled={disabled}
        className={`input select ${open ? 'is-open' : ''} ${className}`}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKey}
      >
        <span className="select__value">{selected?.label ?? ''}</span>
        <span className="select__chev" aria-hidden="true" />
      </button>
      {open && pos && createPortal(
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          className="select__list"
          style={{ left: pos.left, top: pos.top, minWidth: pos.width, maxHeight: pos.maxH, transform: pos.up ? 'translateY(-100%)' : undefined }}
        >
          {options.map((o, i) => (
            <li
              key={`${o.value}-${i}`}
              role="option"
              aria-selected={o.value === current}
              aria-disabled={o.disabled || undefined}
              data-active={i === active}
              className={`select__opt${o.value === current ? ' is-selected' : ''}${o.disabled ? ' is-disabled' : ''}`}
              onMouseEnter={() => !o.disabled && setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(o)}
            >
              <span>{o.label}</span>
              {o.value === current && <Icon name="check" size={14} />}
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </>
  );
}

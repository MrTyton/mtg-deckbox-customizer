import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { FILAMENTS, findNearestFilament } from '../data/filaments';
import type { Filament } from '../engine';

interface SwatchPickerProps {
  /** Currently selected hex (#RRGGBB) */
  value: string;
  onChange: (hex: string) => void;
  label?: string;
  /** Compact trigger (chip + name only, no material line) */
  compact?: boolean;
  disabled?: boolean;
}

export function materialClass(material: string): string {
  const m = material.toLowerCase();
  if (m.includes('silk')) return 'mat-silk';
  if (m.includes('galaxy')) return 'mat-galaxy';
  return 'mat-basic';
}

/** Is the colour so light that its chip needs an outline to be visible on dark UI? */
function isLight(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 200;
}

export function Swatch({ hex, size = 20 }: { hex: string; size?: number }) {
  return (
    <span
      className={`swatch-chip${isLight(hex) ? ' light' : ''}`}
      style={{ background: hex, width: size, height: size }}
    />
  );
}

export function resolveFilament(hex: string): Filament {
  const exact = FILAMENTS.find((f) => f.hex.toLowerCase() === hex.toLowerCase());
  return exact ?? findNearestFilament(hex);
}

const GROUPS: Array<[string, Filament[]]> = (() => {
  const map = new Map<string, Filament[]>();
  for (const f of FILAMENTS) {
    const arr = map.get(f.material) ?? [];
    arr.push(f);
    map.set(f.material, arr);
  }
  return Array.from(map.entries());
})();

export default function SwatchPicker({ value, onChange, label, compact, disabled }: SwatchPickerProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);

  const current = useMemo(() => resolveFilament(value), [value]);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  const closePopover = useCallback((returnFocus: boolean) => {
    setOpen(false);
    setQuery('');
    if (returnFocus) requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
  }, []);

  const groups = GROUPS;
  const q = query.trim().toLowerCase();
  const visibleGroups = useMemo(() => {
    if (!q) return groups;
    return groups
      .map(([material, list]) => {
        const matched = list.filter(
          (f) =>
            f.name.toLowerCase().includes(q) ||
            f.material.toLowerCase().includes(q) ||
            f.hex.toLowerCase().includes(q.replace('#', '')),
        );
        return [material, matched] as [string, Filament[]];
      })
      .filter(([, list]) => list.length > 0);
  }, [groups, q]);

  const reposition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = 344;
    const margin = 12;
    const left = Math.max(margin, Math.min(r.left, window.innerWidth - width - margin));
    const spaceBelow = window.innerHeight - r.bottom - margin;
    const spaceAbove = r.top - margin;
    if (spaceBelow >= 300 || spaceBelow >= spaceAbove) {
      setPos({ left, top: r.bottom + 6, maxHeight: Math.max(220, Math.min(460, spaceBelow - 6)) });
    } else {
      const maxHeight = Math.max(220, Math.min(460, spaceAbove - 6));
      setPos({ left, top: Math.max(margin, r.top - maxHeight - 6), maxHeight });
    }
  }, []);

  useLayoutEffect(() => {
    if (open) reposition();
  }, [open, reposition]);

  // Focus the search box as soon as the popover is mounted so the user can type immediately.
  useEffect(() => {
    if (!open || !pos) return;
    const id = requestAnimationFrame(() => searchRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(id);
  }, [open, pos !== null]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      closePopover(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePopover(true);
    };
    const onScroll = (e: Event) => {
      if (popRef.current?.contains(e.target as Node)) return;
      reposition();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, reposition, closePopover]);

  return (
    <div className={`swatch-picker${compact ? ' compact' : ''}`}>
      {label && <span className="field-label">{label}</span>}
      <button
        type="button"
        ref={triggerRef}
        className={`swatch-trigger${open ? ' open' : ''}`}
        onClick={() => (open ? closePopover(false) : setOpen(true))}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <Swatch hex={current.hex} size={compact ? 18 : 24} />
        <span className="swatch-trigger-text">
          <span className="swatch-name">{current.name}</span>
          {!compact && <span className={`mat-badge ${materialClass(current.material)}`}>{current.material}</span>}
        </span>
        {compact && <span className={`mat-badge tiny ${materialClass(current.material)}`}>{current.material.replace('PLA ', '')}</span>}
        <ChevronDown size={14} className="swatch-caret" />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={popRef}
            className="swatch-popover"
            role="dialog"
            aria-label="Choose filament"
            style={{ left: pos.left, top: pos.top, maxHeight: pos.maxHeight }}
          >
            <div className="swatch-search">
              <Search size={14} className="swatch-search-icon" />
              <input
                ref={searchRef}
                type="text"
                className="swatch-search-input"
                placeholder="Search filaments..."
                value={query}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const first = visibleGroups[0]?.[1][0];
                    if (first) {
                      onChange(first.hex.toUpperCase());
                      closePopover(true);
                    }
                  }
                }}
              />
              {query && (
                <button type="button" className="swatch-search-clear" aria-label="Clear search" onClick={() => { setQuery(''); searchRef.current?.focus(); }}>
                  <X size={13} />
                </button>
              )}
            </div>
            {visibleGroups.length === 0 && <div className="swatch-empty">No matching colors</div>}
            {visibleGroups.map(([material, list]) => (
              <div key={material} className="swatch-group">
                <div className="swatch-group-head">
                  <span className={`mat-badge ${materialClass(material)}`}>{material}</span>
                  <span className="swatch-group-count">{list.length}</span>
                </div>
                <div className="swatch-grid">
                  {list.map((f) => {
                    const selected = f.id === current.id;
                    return (
                      <button
                        type="button"
                        key={f.id}
                        className={`swatch-card${selected ? ' selected' : ''}`}
                        title={`${f.brand} ${f.material} ${f.name} (${f.hex})`}
                        onClick={() => {
                          onChange(f.hex.toUpperCase());
                          closePopover(true);
                        }}
                      >
                        <span className={`swatch-card-chip${isLight(f.hex) ? ' light' : ''}`} style={{ background: f.hex }}>
                          {selected && <Check size={16} color={isLight(f.hex) ? '#000' : '#fff'} strokeWidth={3} />}
                        </span>
                        <span className="swatch-card-name">{f.name}</span>
                        <span className={`mat-badge tiny ${materialClass(f.material)}`}>{f.material.replace('PLA ', '')}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}

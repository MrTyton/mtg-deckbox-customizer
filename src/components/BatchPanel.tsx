import { useMemo } from 'react';
import { Check, ChevronDown, Copy, Download, FileArchive, Image as ImageIcon, Layers, Loader2, Trash2, Upload, X } from 'lucide-react';
import ManaIcon from './ManaIcon';
import { Swatch, materialClass } from './SwatchPicker';
import { boxLabel, modelShortLabel, summarizeFilaments } from './batchUtils';
import type { SavedDeckbox } from '../data/savedBoxes';

interface BatchPanelProps {
  items: SavedDeckbox[];
  selectedIds: Set<string>;
  open: boolean;
  /** e.g. "Exporting 2/3…" while a batch export runs, otherwise null */
  progress: string | null;
  onToggle: () => void;
  onToggleSelect: (id: string) => void;
  onSelectAll: () => void;
  onSelectNone: () => void;
  onLoad: (id: string) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  onExport3mf: () => void;
  onExportZip: () => void;
  onExportPng: () => void;
}

function formatSavedDate(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

export default function BatchPanel({
  items,
  selectedIds,
  open,
  progress,
  onToggle,
  onToggleSelect,
  onSelectAll,
  onSelectNone,
  onLoad,
  onDuplicate,
  onRemove,
  onClear,
  onExport3mf,
  onExportZip,
  onExportPng,
}: BatchPanelProps) {
  const selectedItems = useMemo(() => items.filter((it) => selectedIds.has(it.id)), [items, selectedIds]);
  const usage = useMemo(() => summarizeFilaments(selectedItems), [selectedItems]);
  const selectedCount = selectedItems.length;
  const exporting = progress !== null;

  return (
    <div className={`batch-dock${open ? ' open' : ''}`}>
      <div className="batch-head" onClick={onToggle}>
        <Layers size={16} className="section-icon" />
        <h2>Saved &amp; Batch</h2>
        <span className="batch-count">
          {selectedCount}/{items.length}
        </span>
        <span className="batch-sub">
          {selectedCount} selected / {items.length} saved
        </span>
        <div className="batch-sel-controls" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="mini-btn"
            disabled={selectedCount === items.length}
            onClick={onSelectAll}
          >
            Select All
          </button>
          <button
            type="button"
            className="mini-btn"
            disabled={selectedCount === 0}
            onClick={onSelectNone}
          >
            None
          </button>
        </div>
        <span className="batch-spacer" />
        {progress && (
          <span className="batch-progress">
            <Loader2 size={14} className="spin" />
            {progress}
          </span>
        )}
        <ChevronDown size={16} className="batch-caret" />
      </div>

      {open && (
        <div className="batch-body">
          <div className="batch-filaments">
            <div className="batch-section-title">
              Batch filament summary
              <span>
                {selectedCount > 0
                  ? `${usage.length} unique filament${usage.length === 1 ? '' : 's'} across ${selectedCount} selected box${selectedCount === 1 ? '' : 'es'}`
                  : 'No boxes selected'}
              </span>
            </div>
            {selectedCount > 0 ? (
              <div className="batch-fil-list">
                {usage.map((u) => (
                  <span
                    key={u.id}
                    className="filament-pill"
                    title={`${u.brand} ${u.material} ${u.name} ${u.hex} — used in ${u.boxes} selected box(es)`}
                  >
                    <Swatch hex={u.hex} size={14} />
                    <span className="fp-name">{u.name}</span>
                    <span className={`mat-badge tiny ${materialClass(u.material)}`}>{u.material}</span>
                    <span className="fp-count">×{u.boxes}</span>
                  </span>
                ))}
              </div>
            ) : (
              <div className="empty-note">Check one or more saved boxes below to include them in the batch export.</div>
            )}
          </div>

          <div className="batch-boxes">
            {items.map((item, i) => {
              const selected = selectedIds.has(item.id);
              const label = boxLabel(item, i);
              return (
                <div key={item.id} className={`batch-card${selected ? ' selected' : ' unselected'}`}>
                  <div
                    className="batch-card-top batch-card-select"
                    onClick={() => onToggleSelect(item.id)}
                    role="checkbox"
                    aria-checked={selected}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === ' ' || e.key === 'Enter') {
                        e.preventDefault();
                        onToggleSelect(item.id);
                      }
                    }}
                  >
                    <span className={`batch-check${selected ? ' checked' : ''}`} aria-hidden="true">
                      {selected && <Check size={12} strokeWidth={3} />}
                    </span>
                    <span className="batch-card-name" title={label}>
                      {label}
                    </span>
                    {item.config.flipLid180 && (
                      <span className="flip-badge" title="Lid artwork flipped 180°">
                        180°
                      </span>
                    )}
                    <span className="model-badge">{modelShortLabel(item.config.modelId)}</span>
                  </div>
                  <div className="batch-card-mid">
                    <span className="batch-pips">
                      {item.config.symbols.map((s, k) => (
                        <ManaIcon key={k} code={s.code} badgeColor={s.badgeColor} iconColor={s.iconColor} size={18} />
                      ))}
                      {item.config.symbols.length === 0 && <span className="batch-nopips">no symbols</span>}
                    </span>
                    <span className="batch-meta-right">
                      <span className="batch-dots">
                        {item.colors.map((h) => (
                          <Swatch key={h} hex={h} size={11} />
                        ))}
                      </span>
                      {item.savedAt > 0 && <span className="batch-date">{formatSavedDate(item.savedAt)}</span>}
                    </span>
                  </div>
                  <div className="batch-card-actions">
                    <button type="button" className="mini-btn" onClick={() => onLoad(item.id)} title="Load back into the editor">
                      <Upload size={12} /> Load
                    </button>
                    <button type="button" className="mini-btn" onClick={() => onDuplicate(item.id)} title="Duplicate">
                      <Copy size={12} /> Duplicate
                    </button>
                    <button type="button" className="mini-btn danger" onClick={() => onRemove(item.id)} title="Remove saved box">
                      <X size={12} /> Remove
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="batch-actions">
            <button type="button" className="btn primary" disabled={exporting || selectedCount === 0} onClick={onExportZip}>
              {exporting ? <Loader2 size={15} className="spin" /> : <FileArchive size={15} />}
              Export Batch ({selectedCount})
            </button>
            <button type="button" className="btn" disabled={exporting || selectedCount === 0} onClick={onExport3mf}>
              <Download size={15} />
              Combined .3mf ({selectedCount})
            </button>
            <button type="button" className="btn" disabled={exporting || selectedCount === 0} onClick={onExportPng}>
              <ImageIcon size={15} />
              Summary PNG ({selectedCount})
            </button>
            <button type="button" className="btn ghost" disabled={exporting} onClick={onClear}>
              <Trash2 size={14} />
              Clear All
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

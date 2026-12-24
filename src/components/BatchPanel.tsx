import { useMemo } from 'react';
import { ChevronDown, Copy, Download, FileArchive, Image as ImageIcon, Layers, Loader2, Trash2, Upload, X } from 'lucide-react';
import ManaIcon from './ManaIcon';
import { Swatch, materialClass } from './SwatchPicker';
import { boxLabel, modelShortLabel, summarizeFilaments } from './batchUtils';
import type { BatchItem } from './batchUtils';

interface BatchPanelProps {
  items: BatchItem[];
  open: boolean;
  /** e.g. "Exporting 2/3…" while a batch export runs, otherwise null */
  progress: string | null;
  onToggle: () => void;
  onLoad: (id: string) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  onExport3mf: () => void;
  onExportZip: () => void;
  onExportPng: () => void;
}

export default function BatchPanel({
  items,
  open,
  progress,
  onToggle,
  onLoad,
  onDuplicate,
  onRemove,
  onClear,
  onExport3mf,
  onExportZip,
  onExportPng,
}: BatchPanelProps) {
  const usage = useMemo(() => summarizeFilaments(items), [items]);
  const exporting = progress !== null;

  return (
    <div className={`batch-dock${open ? ' open' : ''}`}>
      <div className="batch-head" onClick={onToggle}>
        <Layers size={16} className="section-icon" />
        <h2>Batch Queue</h2>
        <span className="batch-count">{items.length}</span>
        <span className="batch-sub">
          {usage.length} unique filament{usage.length === 1 ? '' : 's'} across {items.length} box{items.length === 1 ? '' : 'es'}
        </span>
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
                {usage.length} unique filaments across {items.length} boxes
              </span>
            </div>
            <div className="batch-fil-list">
              {usage.map((u) => (
                <span key={u.id} className="filament-pill" title={`${u.brand} ${u.material} ${u.name} ${u.hex} — used in ${u.boxes} box(es)`}>
                  <Swatch hex={u.hex} size={14} />
                  <span className="fp-name">{u.name}</span>
                  <span className={`mat-badge tiny ${materialClass(u.material)}`}>{u.material}</span>
                  <span className="fp-count">×{u.boxes}</span>
                </span>
              ))}
            </div>
          </div>

          <div className="batch-boxes">
            {items.map((item, i) => (
              <div key={item.id} className="batch-card">
                <div className="batch-card-top">
                  <span className="batch-card-name" title={boxLabel(item, i)}>
                    {boxLabel(item, i)}
                  </span>
                  <span className="model-badge">{modelShortLabel(item.config.modelId)}</span>
                </div>
                <div className="batch-card-mid">
                  <span className="batch-pips">
                    {item.config.symbols.map((s, k) => (
                      <ManaIcon key={k} code={s.code} badgeColor={s.badgeColor} iconColor={s.iconColor} size={18} />
                    ))}
                    {item.config.symbols.length === 0 && <span className="batch-nopips">no symbols</span>}
                  </span>
                  <span className="batch-dots">
                    {item.colors.map((h) => (
                      <Swatch key={h} hex={h} size={11} />
                    ))}
                  </span>
                </div>
                <div className="batch-card-actions">
                  <button type="button" className="mini-btn" onClick={() => onLoad(item.id)} title="Load back into the editor">
                    <Upload size={12} /> Load
                  </button>
                  <button type="button" className="mini-btn" onClick={() => onDuplicate(item.id)} title="Duplicate">
                    <Copy size={12} /> Duplicate
                  </button>
                  <button type="button" className="mini-btn danger" onClick={() => onRemove(item.id)} title="Remove from batch">
                    <X size={12} /> Remove
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="batch-actions">
            <button type="button" className="btn primary" disabled={exporting || items.length === 0} onClick={onExportZip}>
              {exporting ? <Loader2 size={15} className="spin" /> : <FileArchive size={15} />}
              Export Batch (.zip)
            </button>
            <button type="button" className="btn" disabled={exporting || items.length === 0} onClick={onExport3mf}>
              <Download size={15} />
              Combined .3mf
            </button>
            <button type="button" className="btn" disabled={exporting || items.length === 0} onClick={onExportPng}>
              <ImageIcon size={15} />
              Summary PNG
            </button>
            <button type="button" className="btn ghost" disabled={exporting} onClick={onClear}>
              <Trash2 size={14} />
              Clear
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

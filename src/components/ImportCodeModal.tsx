import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ClipboardPaste, Plus, X } from 'lucide-react';
import ManaIcon from './ManaIcon';
import { Swatch } from './SwatchPicker';
import { collectColors, modelShortLabel } from './batchUtils';
import { decodeOrderInput } from '../data/orderCode';
import type { SerializableDeckboxConfig } from '../data/savedBoxes';

interface ImportCodeModalProps {
  open: boolean;
  onClose: () => void;
  onImport: (items: Array<{ owner: string; config: SerializableDeckboxConfig }>) => void;
}

export default function ImportCodeModal({ open, onClose, onImport }: ImportCodeModalProps) {
  const [defaultOwner, setDefaultOwner] = useState('');
  const [rawText, setRawText] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(id);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  const decoded = useMemo(() => {
    if (!rawText.trim()) return { items: [], errors: [] };
    return decodeOrderInput(rawText, defaultOwner);
  }, [rawText, defaultOwner]);

  if (!open) return null;

  const handleSubmit = () => {
    if (decoded.items.length === 0) return;
    onImport(decoded.items);
    setRawText('');
    setDefaultOwner('');
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Import share codes"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal">
        <div className="modal-head">
          <ClipboardPaste size={18} className="section-icon" />
          <h2>Import Share Codes</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <label className="field">
            <span className="field-label strong">Owner / Order (optional default)</span>
            <input
              type="text"
              className="text-input"
              value={defaultOwner}
              placeholder="e.g. Dan or Order #104"
              onChange={(e) => setDefaultOwner(e.target.value)}
            />
          </label>

          <label className="field">
            <span className="field-label strong">Share codes</span>
            <textarea
              ref={textareaRef}
              className="text-input code-textarea"
              rows={5}
              value={rawText}
              spellCheck={false}
              placeholder={"Paste one or more SBX1:... / SBXB1:... codes (optional 'Name: SBX1:...' per line)"}
              onChange={(e) => setRawText(e.target.value)}
            />
          </label>

          {decoded.errors.length > 0 && (
            <div className="import-errors">
              {decoded.errors.map((err, i) => (
                <div key={i} className="import-err-row">
                  <AlertTriangle size={13} />
                  <span>{err}</span>
                </div>
              ))}
            </div>
          )}

          {decoded.items.length > 0 && (
            <div className="import-preview">
              <div className="field-label strong">
                Decoded preview ({decoded.items.length} box{decoded.items.length === 1 ? '' : 'es'})
              </div>
              <div className="import-list">
                {decoded.items.map((item, i) => {
                  const colors = collectColors(item.config);
                  return (
                    <div key={i} className="import-row">
                      <div className="import-row-top">
                        <span className="import-row-name">{item.config.text.trim() || `Deckbox ${i + 1}`}</span>
                        {item.owner && <span className="owner-badge">{item.owner}</span>}
                        {item.config.flipLid180 && <span className="flip-badge">180°</span>}
                        <span className="model-badge">{modelShortLabel(item.config.modelId)}</span>
                      </div>
                      <div className="import-row-mid">
                        <span className="batch-pips">
                          {item.config.symbols.map((s, k) => (
                            <ManaIcon key={k} code={s.code} badgeColor={s.badgeColor} iconColor={s.iconColor} size={16} />
                          ))}
                          {item.config.symbols.length === 0 && <span className="batch-nopips">no symbols</span>}
                        </span>
                        <span className="batch-dots">
                          {colors.map((h) => (
                            <Swatch key={h} hex={h} size={11} />
                          ))}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={decoded.items.length === 0}
            onClick={handleSubmit}
          >
            <Plus size={15} />
            Add {decoded.items.length} to Saved &amp; Batch
          </button>
        </div>
      </div>
    </div>
  );
}

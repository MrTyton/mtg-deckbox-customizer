import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, Search, X } from 'lucide-react';
import { autocompleteCards, fetchCardByExactName } from '../data/scryfall';
import type { ScryfallCardSummary } from '../data/scryfall';

interface ScryfallSearchProps {
  onSelectCard: (card: ScryfallCardSummary) => void;
}

const MAX_SUGGESTIONS = 12;

export default function ScryfallSearch({ onSelectCard }: ScryfallSearchProps) {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchCtl = useRef<AbortController | null>(null);
  const fetchCtl = useRef<AbortController | null>(null);

  // ---- debounced autocomplete ----
  useEffect(() => {
    searchCtl.current?.abort();
    const q = query.trim();
    if (q.length < 2) {
      setSuggestions([]);
      setLoading(false);
      setError(null);
      return;
    }
    const ctl = new AbortController();
    searchCtl.current = ctl;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const names = await autocompleteCards(q, ctl.signal);
        if (ctl.signal.aborted) return;
        setSuggestions(names.slice(0, MAX_SUGGESTIONS));
        setActive(0);
        setError(null);
        setOpen(true);
      } catch (e) {
        if (ctl.signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) return;
        setSuggestions([]);
        setError('Card search unavailable (offline?). You can still type a name manually.');
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    }, 300);
    return () => {
      window.clearTimeout(timer);
      ctl.abort();
    };
  }, [query]);

  useEffect(
    () => () => {
      searchCtl.current?.abort();
      fetchCtl.current?.abort();
    },
    [],
  );

  // close on outside click
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const select = useCallback(
    async (name: string) => {
      searchCtl.current?.abort();
      fetchCtl.current?.abort();
      const ctl = new AbortController();
      fetchCtl.current = ctl;
      setOpen(false);
      setLoading(true);
      setError(null);
      try {
        const card = await fetchCardByExactName(name, ctl.signal);
        if (ctl.signal.aborted) return;
        onSelectCard(card);
        setQuery('');
        setSuggestions([]);
      } catch (e) {
        if (ctl.signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) return;
        setError(`Could not load "${name}" from Scryfall.`);
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    },
    [onSelectCard],
  );

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open && suggestions.length) setOpen(true);
      setActive((a) => Math.min(a + 1, Math.max(suggestions.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter') {
      if (open && suggestions[active]) {
        e.preventDefault();
        void select(suggestions[active]);
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setOpen(false);
      }
    }
  };

  return (
    <div className="scry" ref={wrapRef}>
      <span className="field-label strong">Quick fill from a card</span>
      <div className="scry-anchor">
      <div className="scry-box">
        <Search size={14} className="scry-icon" />
        <input
          ref={inputRef}
          className="scry-input"
          type="text"
          value={query}
          placeholder="Search MTG card (Scryfall)..."
          spellCheck={false}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => suggestions.length > 0 && setOpen(true)}
          onKeyDown={onKeyDown}
        />
        {loading && <Loader2 size={14} className="spin scry-spin" />}
        {!loading && query && (
          <button
            type="button"
            className="swatch-search-clear"
            aria-label="Clear search"
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
          >
            <X size={13} />
          </button>
        )}
      </div>
      {error && (
        <div className="scry-error">
          <AlertTriangle size={12} />
          {error}
        </div>
      )}
      {open && suggestions.length > 0 && (
        <ul className="scry-list" role="listbox">
          {suggestions.map((s, i) => (
            <li
              key={s}
              role="option"
              aria-selected={i === active}
              className={`scry-item${i === active ? ' active' : ''}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                void select(s);
              }}
            >
              {s}
            </li>
          ))}
        </ul>
      )}
      </div>
    </div>
  );
}

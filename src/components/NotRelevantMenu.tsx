import { useEffect, useRef, useState } from 'react';
import { Ban, ChevronDown } from 'lucide-react';
import { NOT_RELEVANT_REASONS } from '../lib/notRelevant';
import type { NotRelevantReason } from '../types';

interface Props {
  onSelect: (reason: NotRelevantReason) => void;
  label?: string;
}

/** Dropdown listing the reasons a job is not relevant, with Job-search feedback wired by the caller. */
export function NotRelevantMenu({ onSelect, label = 'Not relevant' }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="not-relevant-menu" ref={rootRef}>
      <button type="button" className="btn btn-ghost btn-sm" aria-haspopup="menu" aria-expanded={open} onClick={(event) => { event.stopPropagation(); setOpen((v) => !v); }}>
        <Ban size={13} /> {label} <ChevronDown size={13} />
      </button>
      {open ? (
        <div className="not-relevant-panel" role="menu" aria-label="Why is this not relevant?">
          <p className="not-relevant-hint">Why is it not relevant?</p>
          {NOT_RELEVANT_REASONS.map((reason) => (
            <button
              key={reason.id}
              type="button"
              role="menuitem"
              className="not-relevant-item"
              onClick={(event) => {
                event.stopPropagation();
                setOpen(false);
                onSelect(reason.id);
              }}
            >
              <strong>{reason.label}</strong>
              <span>{reason.hint}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

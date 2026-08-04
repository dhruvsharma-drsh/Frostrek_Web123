'use client';

import React, { useState, useRef, useEffect } from 'react';
import { Clock, ChevronDown } from 'lucide-react';

const TIME_OPTIONS = Array.from({ length: 48 }, (_, i) => {
  const hours = Math.floor(i / 2);
  const minutes = (i % 2) * 30;
  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const value = `${hh}:${mm}`;
  const period = hours >= 12 ? 'PM' : 'AM';
  const displayHours = hours % 12 === 0 ? 12 : hours % 12;
  const label = `${displayHours}:${mm === '0' ? '00' : mm} ${period}`;
  return { value, label };
});

export default function TimePicker({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange: (val: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selectedOption = TIME_OPTIONS.find((t) => t.value === value) || {
    value: value || '09:00',
    label: value || '9:00 AM',
  };

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [open]);

  useEffect(() => {
    if (open && listRef.current) {
      const selectedEl = listRef.current.querySelector('[data-selected="true"]');
      if (selectedEl) {
        selectedEl.scrollIntoView({ block: 'nearest' });
      }
    }
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all ${
          open
            ? 'border-[#336B55] bg-[#336B55]/10 text-[#336B55] ring-2 ring-[#336B55]/20'
            : 'border-panel-border bg-input-bg/70 text-foreground hover:border-[#336B55]/40 hover:bg-input-bg'
        } ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
      >
        <div className="flex items-center gap-1.5">
          <Clock size={13} className="text-[#336B55]" />
          <span>{selectedOption.label}</span>
        </div>
        <ChevronDown
          size={14}
          className={`text-muted transition-transform duration-200 ${open ? 'rotate-180 text-[#336B55]' : ''}`}
        />
      </button>

      {open && (
        <div
          ref={listRef}
          className="absolute left-0 mt-1.5 w-36 max-h-52 overflow-y-auto rounded-xl border border-panel-border bg-[var(--panel-bg)] p-1 z-50 shadow-xl divide-y-0 text-sm"
          style={{
            boxShadow: '0 12px 32px rgba(0,0,0,0.15)',
          }}
        >
          {TIME_OPTIONS.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                data-selected={isSelected}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full text-left px-3 py-1.5 rounded-lg font-medium transition-colors text-xs flex items-center justify-between ${
                  isSelected
                    ? 'bg-[#336B55] text-white font-bold'
                    : 'text-foreground hover:bg-[#336B55]/15 hover:text-[#336B55]'
                }`}
              >
                <span>{opt.label}</span>
                {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-white ml-1" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

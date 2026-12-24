import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";

export interface CustomSelectOption<T extends string | number> {
  value: T;
  label: string;
  sublabel?: string;
  meta?: string;
  icon?: React.ReactNode;
}

interface CustomSelectProps<T extends string | number> {
  id?: string;
  options: readonly CustomSelectOption<T>[];
  value: T;
  onChange: (next: T) => void;
  placeholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

/**
 * Popover Select (zero OS-native <select> chrome):
 * ::before surface scales from 0.96 without text wobble, animated @property scroll masks,
 * keyboard ArrowUp/ArrowDown/Enter/Escape navigation, optional inline search & asset icons.
 */
export function CustomSelect<T extends string | number>({
  id,
  options,
  value,
  onChange,
  placeholder = "Select…",
  searchable = false,
  searchPlaceholder = "Search…",
  ariaLabel,
  disabled = false,
}: CustomSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hiIdx, setHiIdx] = useState(0);
  const [scrollMask, setScrollMask] = useState({ up: false, down: false });

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const selected = useMemo(
    () => options.find((o) => o.value === value) ?? null,
    [options, value]
  );

  const filtered = useMemo(() => {
    if (!searchable || !query.trim()) return options;
    const q = query.trim().toLowerCase();
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.sublabel && o.sublabel.toLowerCase().includes(q)) ||
        String(o.value).toLowerCase().includes(q)
    );
  }, [options, searchable, query]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const selIdx = filtered.findIndex((o) => o.value === value);
    setHiIdx(selIdx >= 0 ? selIdx : 0);
    if (searchable) {
      const t = window.setTimeout(() => searchRef.current?.focus(), 20);
      return () => window.clearTimeout(t);
    }
  }, [open]);

  useEffect(() => {
    setHiIdx(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        if (filtered.length === 0) return;
        setHiIdx((i) => Math.min(filtered.length - 1, i + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (filtered.length === 0) return;
        setHiIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (filtered[hiIdx]) {
          onChange(filtered[hiIdx].value);
          setOpen(false);
          triggerRef.current?.focus();
        }
      }
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, filtered, hiIdx, onChange]);

  const updateMask = () => {
    const el = listRef.current;
    if (!el) return;
    setScrollMask({
      up: el.scrollTop > 4,
      down: el.scrollTop + el.clientHeight < el.scrollHeight - 4,
    });
  };

  useEffect(() => {
    if (open) updateMask();
  }, [open, filtered.length]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(".cselect__opt--hi");
    el?.scrollIntoView({ block: "nearest" });
  }, [open, hiIdx]);

  return (
    <div
      className="cselect"
      ref={wrapRef}
      onBlur={(e) => {
        if (open && e.relatedTarget instanceof Node && !wrapRef.current?.contains(e.relatedTarget)) {
          setOpen(false);
        }
      }}
    >
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        data-open={open ? "true" : undefined}
        className="cselect__trigger interactive"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="cselect__val">
          {selected?.icon}
          <span className="cselect__val-text">{selected ? selected.label : placeholder}</span>
          {selected?.sublabel && (
            <span className="cselect__val-sub">{selected.sublabel}</span>
          )}
        </span>
        <span className="row-inline" style={{ gap: "6px", flexShrink: 0 }}>
          {selected?.meta && <span className="cselect__meta mono">{selected.meta}</span>}
          <ChevronDown
            size={14}
            className="cselect__chev"
            style={{ transform: open ? "rotate(180deg)" : "none" }}
            aria-hidden="true"
          />
        </span>
      </button>

      {open && (
        <div className="cselect__menu">
          {searchable && (
            <div className="cselect__search">
              <Search size={13} style={{ color: "var(--icon)", flexShrink: 0 }} aria-hidden="true" />
              <input
                ref={searchRef}
                type="text"
                className="cselect__search-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label="Filter options"
              />
            </div>
          )}

          <div
            ref={listRef}
            role="listbox"
            aria-label={ariaLabel || "Options"}
            onScroll={updateMask}
            data-can-scroll-up={scrollMask.up ? "true" : undefined}
            data-can-scroll-down={scrollMask.down ? "true" : undefined}
            className="cselect__list scroll-masked"
          >
            {filtered.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHi = idx === hiIdx;
              return (
                <button
                  key={String(opt.value)}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`cselect__opt ${isHi ? "cselect__opt--hi" : ""} ${
                    isSelected ? "cselect__opt--sel" : ""
                  }`}
                  onMouseEnter={() => setHiIdx(idx)}
                  onFocus={() => setHiIdx(idx)}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                >
                  <span className="cselect__opt-left">
                    {opt.icon}
                    <span className="cselect__opt-label">{opt.label}</span>
                    {opt.sublabel && <span className="cselect__opt-sub">{opt.sublabel}</span>}
                  </span>
                  <span className="cselect__opt-right">
                    {opt.meta && <span className="mono cselect__meta">{opt.meta}</span>}
                    <span className="cselect__check">
                      {isSelected && <Check size={13} aria-hidden="true" />}
                    </span>
                  </span>
                </button>
              );
            })}
            {filtered.length === 0 && (
              <div className="cselect__empty">No matches</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

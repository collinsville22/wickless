import React, { useEffect, useLayoutEffect, useRef, useState } from "react";

export interface SlidingTabItem<T extends string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
}

interface SlidingTabsProps<T extends string> {
  items: readonly SlidingTabItem<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  variant?: "pill" | "underline";
  idPrefix?: string;
  className?: string;
}

export function SlidingTabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  variant = "underline",
  idPrefix,
  className = "",
}: SlidingTabsProps<T>) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [metric, setMetric] = useState<{ x: number; w: number; ready: boolean }>({
    x: 0,
    w: 0,
    ready: false,
  });

  const activeIdx = Math.max(
    0,
    items.findIndex((item) => item.id === value)
  );

  const measure = () => {
    const el = btnRefs.current[activeIdx];
    if (!el) return;
    setMetric({ x: el.offsetLeft, w: el.offsetWidth, ready: true });
  };

  const labelsKey = items.map((item) => item.label).join("|");

  useLayoutEffect(() => {
    measure();
  }, [activeIdx, items.length, value, labelsKey]);

  useEffect(() => {
    const node = listRef.current;
    const activeBtn = btnRefs.current[activeIdx];
    let cancelled = false;
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!cancelled) measure();
      });
    }
    if (!node || typeof ResizeObserver === "undefined") {
      return () => {
        cancelled = true;
      };
    }
    const ro = new ResizeObserver(() => measure());
    ro.observe(node);
    if (activeBtn) ro.observe(activeBtn);
    return () => {
      cancelled = true;
      ro.disconnect();
    };
  }, [activeIdx, items.length, labelsKey]);

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % items.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + items.length) % items.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = items.length - 1;
    if (nextIdx !== null) {
      e.preventDefault();
      btnRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`stabs stabs--${variant} ${className}`}
    >
      {metric.ready && (
        <span
          key="persistent-indicator"
          aria-hidden="true"
          className={`stabs__indicator stabs__indicator--${variant}`}
          style={
            variant === "underline"
              ? { transform: `translateX(${metric.x}px) scaleX(${metric.w})` }
              : { transform: `translateX(${metric.x}px)`, width: `${metric.w}px` }
          }
        />
      )}
      {items.map((item, idx) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            id={idPrefix ? `${idPrefix}-${item.id}` : undefined}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className="stabs__tab interactive"
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
          >
            {item.icon}
            <span className="stabs__label">{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}

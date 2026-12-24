import React from "react";

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
  tone?: "default" | "long" | "short";
  icon?: React.ReactNode;
}

interface SlidingSegmentedProps<T extends string | number> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  size?: "sm" | "md";
  className?: string;
}

export function SlidingSegmented<T extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
  size = "md",
  className = "",
}: SlidingSegmentedProps<T>) {
  const activeIdx = Math.max(
    0,
    options.findIndex((o) => o.value === value)
  );

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`sseg sseg--${size} ${className}`}
      style={{ "--seg-n": options.length } as React.CSSProperties}
    >
      <span
        key="persistent-thumb"
        aria-hidden="true"
        className="sseg__thumb"
        style={{
          transform: `translateX(${activeIdx * 100}%)`,
        }}
      />
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            aria-pressed={active}
            className={`sseg__btn ${opt.tone ? `sseg__btn--${opt.tone}` : ""}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.icon}
            <span className="sseg__label">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

import React from "react";

interface RollingNumberProps {
  value: string;
  unit?: string;
  splitDecimals?: boolean;
  className?: string;
}

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function DigitColumn({ digit }: { digit: number }) {
  return (
    <span className="rnum__slot" aria-hidden="true">
      <span
        className="rnum__strip"
        style={{ transform: `translate3d(0, -${digit * 10}%, 0)` }}
      >
        {DIGITS.map((d) => (
          <span key={d} className="rnum__digit">
            {d}
          </span>
        ))}
      </span>
    </span>
  );
}

function renderSegment(str: string, keyPrefix: string) {
  const chars = Array.from(str);
  return chars.map((ch, idx) => {
    const posFromRight = chars.length - 1 - idx;
    if (ch >= "0" && ch <= "9") {
      return <DigitColumn key={`${keyPrefix}-d${posFromRight}`} digit={Number(ch)} />;
    }
    return (
      <span key={`${keyPrefix}-s${posFromRight}-${ch}`} className="rnum__sep" aria-hidden="true">
        {ch}
      </span>
    );
  });
}

/**
 * Benji Taylor mechanical vertical digit odometer paired with split-decimal hierarchy.
 * Screen readers receive the exact string via sr-only; visual digits roll smoothly without jitter.
 */
export const RollingNumber: React.FC<RollingNumberProps> = ({
  value,
  unit,
  splitDecimals = true,
  className = "",
}) => {
  const dotIdx = splitDecimals ? value.lastIndexOf(".") : -1;
  const wholePart = dotIdx >= 0 ? value.slice(0, dotIdx) : value;
  const fracPart = dotIdx >= 0 ? value.slice(dotIdx) : "";

  return (
    <span className={`rnum mono ${className}`}>
      <span className="sr-only">
        {value}
        {unit ? ` ${unit}` : ""}
      </span>
      <span className="rnum__whole">{renderSegment(wholePart, "w")}</span>
      {fracPart && <span className="split-frac">{renderSegment(fracPart, "f")}</span>}
      {unit && <span className="kpi-unit">{unit}</span>}
    </span>
  );
};

import React from "react";

interface SplitNumberProps {
  value: string;
  unit?: string;
}

/**
 * Benji Taylor FinanceLook / DimensionalLook typographic signature:
 * Primary integer sits in sharp slate ink; fractional decimals dim softly so big figures breathe.
 */
export const SplitNumber: React.FC<SplitNumberProps> = ({ value, unit }) => {
  const dotIdx = value.lastIndexOf(".");
  if (dotIdx === -1) {
    return (
      <>
        <span>{value}</span>
        {unit && <span className="kpi-unit">{unit}</span>}
      </>
    );
  }
  const whole = value.slice(0, dotIdx);
  const frac = value.slice(dotIdx);
  return (
    <>
      <span>{whole}</span>
      <span className="split-frac">{frac}</span>
      {unit && <span className="kpi-unit">{unit}</span>}
    </>
  );
};

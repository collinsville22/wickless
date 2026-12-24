import React, { useEffect, useRef, useState } from "react";

interface SmoothCollapseProps {
  open: boolean;
  children: React.ReactNode;
  className?: string;
}

/**
 * Benji Taylor Collapse primitive:
 * CSS Grid 0fr -> 1fr with asymmetric opacity curve, held snapshot while closing,
 * and overflow released to visible once open so focus halos never clip.
 */
export const SmoothCollapse: React.FC<SmoothCollapseProps> = ({
  open,
  children,
  className = "",
}) => {
  const heldRef = useRef<React.ReactNode>(children);
  const [moving, setMoving] = useState(false);
  const [renderContent, setRenderContent] = useState(open);

  if (open) {
    heldRef.current = children;
  }

  useEffect(() => {
    if (open) {
      setRenderContent(true);
      setMoving(true);
      const t = window.setTimeout(() => setMoving(false), 380);
      return () => window.clearTimeout(t);
    } else if (renderContent) {
      setMoving(true);
      const t = window.setTimeout(() => {
        setMoving(false);
        setRenderContent(false);
      }, 360);
      return () => window.clearTimeout(t);
    }
  }, [open]);

  return (
    <div
      className={`scollapse ${className}`}
      data-open={open ? "true" : undefined}
      data-moving={moving ? "true" : undefined}
      aria-hidden={!open}
    >
      <div className="scollapse__inner">
        {renderContent ? (open ? children : heldRef.current) : null}
      </div>
    </div>
  );
};

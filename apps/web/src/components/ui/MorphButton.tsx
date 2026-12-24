import React from "react";
import { Loader2 } from "lucide-react";

interface MorphButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  label: string;
  pending?: boolean;
  pendingLabel?: string;
  icon?: React.ReactNode;
  variant?: "primary" | "long" | "short" | "pq" | "default" | "ghost" | "refusal";
  size?: "sm" | "md" | "lg";
}

/**
 * Stateful Push Button:
 * Single grid-area slot crossfades idle <-> pending without layout snap,
 * spinner starts rotating immediately, asymmetric optical icon padding, scale(0.97) press.
 */
export const MorphButton: React.FC<MorphButtonProps> = ({
  label,
  pending = false,
  pendingLabel = "Executing…",
  icon,
  variant = "primary",
  size = "lg",
  disabled,
  className = "",
  type = "button",
  ...rest
}) => {
  const variantClass =
    variant === "primary"
      ? "btn-primary"
      : variant === "long"
      ? "btn-long"
      : variant === "short"
      ? "btn-short"
      : variant === "pq"
      ? "btn-pq"
      : variant === "ghost"
      ? "btn-ghost"
      : variant === "refusal"
      ? "btn-refusal"
      : "";
  const sizeClass = size === "lg" ? "btn-lg" : size === "sm" ? "btn-sm" : "";

  return (
    <button
      type={type}
      disabled={disabled || pending}
      data-pending={pending ? "true" : undefined}
      data-leading={icon || pending ? "true" : undefined}
      className={`btn mbtn interactive ${variantClass} ${sizeClass} ${className}`}
      {...rest}
    >
      <span className="mbtn__grid">
        <span className="mbtn__slot" data-visible={!pending ? "true" : undefined}>
          {icon && <span className="mbtn__icon">{icon}</span>}
          <span className="mbtn__label">{label}</span>
        </span>
        <span className="mbtn__slot" data-visible={pending ? "true" : undefined} aria-hidden={!pending}>
          <Loader2 size={14} className="spin mbtn__icon" aria-hidden="true" />
          <span className="mbtn__label">{pendingLabel}</span>
        </span>
      </span>
    </button>
  );
};

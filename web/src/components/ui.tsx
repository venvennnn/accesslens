import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { InferenceSourceLabel } from "../contracts";

export function Logo({ size = 38 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 38 38" fill="none" aria-hidden="true">
      <path d="M19 3 34 11.5v15L19 35 4 26.5v-15z" fill="#fff" stroke="#10201F" strokeWidth="2" strokeLinejoin="round" />
      <path d="M4 11.5 19 20l15-8.5M19 20v15" stroke="#10201F" strokeWidth="2" strokeLinejoin="round" />
      <path d="M10 23.5 19 28.5 27 24" stroke="#E07B00" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function InferenceBadge({ source }: { source: InferenceSourceLabel | null }) {
  if (source === "ON_DEVICE") {
    return <span className="pill badge-device">⚡ On-device</span>;
  }
  if (source === "IN_CLOUD") {
    return <span className="pill badge-cloud">☁ Cloud</span>;
  }
  return <span className="pill badge-plain">Filled in by you</span>;
}

export function IconButton(props: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode }) {
  const { label, children, ...rest } = props;
  return (
    <button type="button" className="btn-icon" aria-label={label} {...rest}>
      {children}
    </button>
  );
}

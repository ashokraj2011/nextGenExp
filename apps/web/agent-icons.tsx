import type { AgentIconKey, AgentTone } from "../../packages/contracts/custom-agents";

/**
 * Original 24x24 geometric SVG glyphs for Saved @Agent specialists (copyright-safe).
 */
export function AgentGlyph({ iconKey, size = 18 }: { iconKey: AgentIconKey; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };

  switch (iconKey) {
    case "wealth":
      return (
        <svg {...common}>
          <path d="M4 18.5h16" />
          <path d="M6 15l4-4 3.2 2.6L18 7.5" />
          <path d="M14.8 7.5H18v3.2" />
          <circle cx="10" cy="11" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="13.2" cy="13.6" r="1.1" fill="currentColor" stroke="none" />
        </svg>
      );
    case "crm":
      return (
        <svg {...common}>
          <circle cx="12" cy="9.2" r="2.6" fill="currentColor" fillOpacity="0.14" />
          <path d="M7.8 16c.8-2 2.4-3 4.2-3s3.4 1 4.2 3" />
          <path d="M4.5 9.5a8.2 8.2 0 0 1 13.5-3.4" />
          <path d="M19.5 14.5a8.2 8.2 0 0 1-13.5 3.4" />
        </svg>
      );
    case "analytics":
      return (
        <svg {...common}>
          <rect x="4" y="4" width="16" height="16" rx="2.5" fill="currentColor" fillOpacity="0.08" />
          <path d="M8 15.5v-4" />
          <path d="M12 15.5v-7" />
          <path d="M16 15.5v-5.5" />
        </svg>
      );
    case "content":
      return (
        <svg {...common}>
          <rect x="4" y="4" width="16" height="16" rx="2.5" fill="currentColor" fillOpacity="0.08" />
          <rect x="6.5" y="6.8" width="6.5" height="4.5" rx="0.9" fill="currentColor" fillOpacity="0.18" />
          <path d="M6.5 14.3h11" />
          <path d="M6.5 17h7" />
        </svg>
      );
    case "ops":
      return (
        <svg {...common}>
          <path d="M4 12h3.5l2-5 3.8 10 2.2-5H20" />
          <circle cx="19.5" cy="12" r="1.1" fill="currentColor" stroke="none" />
        </svg>
      );
    case "shield":
      return (
        <svg {...common}>
          <path d="M12 3.8l6.8 2.8v5.4c0 4.2-2.9 7.2-6.8 8.4-3.9-1.2-6.8-4.2-6.8-8.4V6.6L12 3.8z" fill="currentColor" fillOpacity="0.12" />
          <path d="M9.4 12.1l1.8 1.8 3.6-3.7" />
        </svg>
      );
    case "globe":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8" fill="currentColor" fillOpacity="0.08" />
          <ellipse cx="12" cy="12" rx="3.4" ry="8" />
          <path d="M4.5 12h15" />
        </svg>
      );
    case "code":
      return (
        <svg {...common}>
          <path d="M8.5 8l-4 4 4 4" />
          <path d="M15.5 8l4 4-4 4" />
          <path d="M13.5 6l-3 12" />
        </svg>
      );
    case "spark":
    default:
      return (
        <svg {...common}>
          <path
            d="M12 3.8l1.9 5.3 5.3 1.9-5.3 1.9-1.9 5.3-1.9-5.3-5.3-1.9 5.3-1.9L12 3.8z"
            fill="currentColor"
            fillOpacity="0.16"
          />
        </svg>
      );
  }
}

export function AgentIconBadge({
  iconKey,
  tone,
  size = "md",
}: {
  iconKey: AgentIconKey;
  tone: AgentTone;
  size?: "xs" | "sm" | "md" | "lg";
}) {
  const px = size === "xs" ? 13 : size === "sm" ? 15 : size === "lg" ? 22 : 18;
  return (
    <span className={`agent-icon-badge tone-${tone} size-${size}`} aria-hidden="true">
      <AgentGlyph iconKey={iconKey} size={px} />
    </span>
  );
}

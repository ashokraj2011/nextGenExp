import type { OnboardingCategory } from "../../packages/contracts/tool-onboarding";

export type DatabaseEngine = "postgres" | "dynamodb" | "snowflake";

export type ConnectorIconKey =
  | "rest_api"
  | "postgres"
  | "dynamodb"
  | "snowflake"
  | "salesforce_360"
  | "segment_cdp"
  | "adobe_aem"
  | "mcp_server"
  | "custom";

export type ConnectorIconTone =
  | "emerald"
  | "cobalt"
  | "amber"
  | "sky"
  | "azure"
  | "teal"
  | "rose"
  | "violet"
  | "slate";

/**
 * Resolves a connector template, category, or database engine to an original,
 * copyright-safe geometric icon key and color tone (no third-party trademarked logos).
 */
export function resolveConnectorIcon(input: {
  templateId?: string;
  category: OnboardingCategory;
  databaseEngine?: DatabaseEngine;
}): { key: ConnectorIconKey; tone: ConnectorIconTone } {
  const { templateId, category, databaseEngine } = input;
  if (templateId === "tpl_db_postgres" || databaseEngine === "postgres") {
    return { key: "postgres", tone: "cobalt" };
  }
  if (templateId === "tpl_db_dynamodb" || databaseEngine === "dynamodb") {
    return { key: "dynamodb", tone: "amber" };
  }
  if (templateId === "tpl_db_snowflake" || databaseEngine === "snowflake") {
    return { key: "snowflake", tone: "sky" };
  }
  switch (category) {
    case "rest_api":
      return { key: "rest_api", tone: "emerald" };
    case "database":
      return { key: "postgres", tone: "cobalt" };
    case "salesforce_360":
      return { key: "salesforce_360", tone: "azure" };
    case "segment_cdp":
      return { key: "segment_cdp", tone: "teal" };
    case "adobe_aem":
      return { key: "adobe_aem", tone: "rose" };
    case "mcp_server":
      return { key: "mcp_server", tone: "violet" };
    case "custom":
      return { key: "custom", tone: "slate" };
  }
}

/**
 * Original 24x24 geometric SVG glyphs designed specifically for enterprise tool categories.
 * Avoids any third-party brand marks, wordmarks, or trademarked mascots.
 */
export function ConnectorGlyph({ iconKey, size = 20 }: { iconKey: ConnectorIconKey; size?: number }) {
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
    case "rest_api":
      // Curly API braces framing bidirectional request/response arrows
      return (
        <svg {...common}>
          <path d="M6.5 4.5C5 4.5 4.5 5.4 4.5 6.8v2.7c0 1.2-.6 2-1.5 2.5.9.5 1.5 1.3 1.5 2.5v2.7c0 1.4.5 2.3 2 2.3" />
          <path d="M17.5 4.5c1.5 0 2 .9 2 2.3v2.7c0 1.2.6 2 1.5 2.5-.9.5-1.5 1.3-1.5 2.5v2.7c0 1.4-.5 2.3-2 2.3" />
          <path d="M8.5 9.5h7" />
          <path d="M13.5 7.5l2 2-2 2" />
          <path d="M15.5 14.5h-7" />
          <path d="M10.5 12.5l-2 2 2 2" />
        </svg>
      );

    case "postgres":
      // Relational SQL table & schema grid with primary-key indicator
      return (
        <svg {...common}>
          <rect x="3.5" y="4" width="17" height="16" rx="2.5" fill="currentColor" fillOpacity="0.08" />
          <path d="M3.5 9h17" />
          <path d="M3.5 14.5h17" />
          <path d="M9.5 9v11" />
          <circle cx="6.5" cy="6.5" r="0.9" fill="currentColor" stroke="none" />
          <path d="M12.5 11.75h5" />
          <path d="M12.5 17.25h3.5" />
        </svg>
      );

    case "dynamodb":
      // Partitioned key-value stack with high-throughput lightning bolt
      return (
        <svg {...common}>
          <ellipse cx="9.5" cy="6" rx="6" ry="2.4" fill="currentColor" fillOpacity="0.12" />
          <path d="M3.5 6v10.5c0 1.3 2.7 2.4 6 2.4 1.1 0 2.1-.13 3-.35" />
          <path d="M3.5 11.2c0 1.3 2.7 2.4 6 2.4.75 0 1.47-.06 2.12-.17" />
          <path d="M15.5 6v3.5" />
          <path
            d="M17.2 10.5l-3.7 5.2h3.1l-.9 4.8 4.8-6.3h-3.1l-.2-3.7z"
            fill="currentColor"
            fillOpacity="0.2"
          />
        </svg>
      );

    case "snowflake":
      // Generic 6-axis analytical data-warehouse lattice with vertex nodes
      return (
        <svg {...common}>
          <path d="M12 3.5v17" />
          <path d="M4.6 7.75l14.8 8.5" />
          <path d="M19.4 7.75l-14.8 8.5" />
          <polygon points="12,8.5 15,10.25 15,13.75 12,15.5 9,13.75 9,10.25" fill="currentColor" fillOpacity="0.16" />
          <circle cx="12" cy="3.5" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="12" cy="20.5" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="4.6" cy="7.75" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="19.4" cy="16.25" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="19.4" cy="7.75" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="4.6" cy="16.25" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      );

    case "salesforce_360":
      // 360-degree orbital ring encircling a unified customer profile node
      return (
        <svg {...common}>
          <circle cx="12" cy="9.2" r="2.6" fill="currentColor" fillOpacity="0.14" />
          <path d="M7.8 16c.8-2 2.4-3 4.2-3s3.4 1 4.2 3" />
          <path d="M4.4 9.5a8.2 8.2 0 0 1 13.7-3.4" />
          <path d="M18.3 3.7v2.7h-2.7" />
          <path d="M19.6 14.5a8.2 8.2 0 0 1-13.7 3.4" />
          <path d="M5.7 20.3v-2.7h2.7" />
        </svg>
      );

    case "segment_cdp":
      // Multi-channel event streams converging into a unified audience hub
      return (
        <svg {...common}>
          <circle cx="4.8" cy="6" r="1.6" fill="currentColor" fillOpacity="0.18" />
          <circle cx="4.8" cy="12" r="1.6" fill="currentColor" fillOpacity="0.18" />
          <circle cx="4.8" cy="18" r="1.6" fill="currentColor" fillOpacity="0.18" />
          <path d="M6.4 6c2.6 0 3.2 4.2 5.4 5.2" />
          <path d="M6.4 12h5.1" />
          <path d="M6.4 18c2.6 0 3.2-4.2 5.4-5.2" />
          <circle cx="16.2" cy="12" r="4.2" fill="currentColor" fillOpacity="0.14" />
          <circle cx="16.2" cy="12" r="1.4" fill="currentColor" stroke="none" />
        </svg>
      );

    case "adobe_aem":
      // Structured headless Content Fragment canvas with layout blocks & publish spark
      return (
        <svg {...common}>
          <rect x="3.5" y="4" width="17" height="16" rx="2.5" fill="currentColor" fillOpacity="0.07" />
          <rect x="6" y="6.5" width="7" height="5" rx="1" fill="currentColor" fillOpacity="0.18" />
          <path d="M15.5 7.5h2.5" />
          <path d="M15.5 10.5h2.5" />
          <path d="M6 14.5h12" />
          <path d="M6 17.3h7.5" />
          <circle cx="17.2" cy="17.2" r="1.1" fill="currentColor" stroke="none" />
        </svg>
      );

    case "mcp_server":
      // Protocol bridge linking an agent diamond to symmetric tool sockets
      return (
        <svg {...common}>
          <polygon points="12,4.5 15.8,8.3 12,12.1 8.2,8.3" fill="currentColor" fillOpacity="0.16" />
          <path d="M12 12.1v3.4" />
          <path d="M12 15.5l-5.5 2.5" />
          <path d="M12 15.5l5.5 2.5" />
          <circle cx="5.2" cy="18.6" r="1.7" fill="currentColor" fillOpacity="0.16" />
          <circle cx="18.8" cy="18.6" r="1.7" fill="currentColor" fillOpacity="0.16" />
        </svg>
      );

    case "custom":
      // Modular webhook pulse / custom endpoint node
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="2.6" fill="currentColor" fillOpacity="0.2" />
          <path d="M12 4.2v3.2" />
          <path d="M12 16.6v3.2" />
          <path d="M4.2 12h3.2" />
          <path d="M16.6 12h3.2" />
          <path d="M6.8 6.8l2.1 2.1" />
          <path d="M15.1 15.1l2.1 2.1" />
          <circle cx="12" cy="4.2" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="19.8" cy="12" r="1.1" fill="currentColor" stroke="none" />
          <circle cx="4.2" cy="12" r="1.1" fill="currentColor" stroke="none" />
        </svg>
      );
  }
}

export function ConnectorIconBadge({
  templateId,
  category,
  databaseEngine,
  size = "md",
}: {
  templateId?: string;
  category: OnboardingCategory;
  databaseEngine?: DatabaseEngine;
  size?: "sm" | "md" | "lg";
}) {
  const { key, tone } = resolveConnectorIcon({ templateId, category, databaseEngine });
  const px = size === "sm" ? 15 : size === "lg" ? 22 : 19;
  return (
    <span className={`onboarding-card-icon tone-${tone} size-${size}`} aria-hidden="true">
      <ConnectorGlyph iconKey={key} size={px} />
    </span>
  );
}

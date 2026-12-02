import { useMemo, useState } from "react";
import {
  BookOpenText,
  Code2,
  Landmark,
  Layers,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { adminPaths } from "../../packages/contracts/admin-paths";
import {
  ADMIN_TENANTS,
  resolveAdminLocation,
  withThreadParam,
  type AdminTenant,
  type NavIcon,
} from "./admin-tenants";

export const developerGuideHref = (guide = "start") => adminPaths.help + "?guide=" + encodeURIComponent(guide);

export function diagnosticHref(path: typeof adminPaths.logs | typeof adminPaths.inspector, thread?: string, turn?: string) {
  const params = new URLSearchParams();
  if (thread) params.set("thread", thread);
  if (turn) params.set("turn", turn);
  return params.size ? path + "?" + params : path;
}

const liveWorkspaces: readonly { label: string; shortLabel: string; path: string; Icon: NavIcon }[] = [
  { label: "Brokerage Chat (/)", shortLabel: "Brokerage", path: "/", Icon: Landmark },
  { label: "Recommendation Chat (/recommendations)", shortLabel: "PZN Chat", path: "/recommendations", Icon: Sparkles },
];

const docDestinations: readonly { label: string; shortLabel: string; path: string; Icon: NavIcon }[] = [
  { label: "Core Architecture", shortLabel: "Arch", path: adminPaths.architecture, Icon: Layers },
  { label: "System Guide", shortLabel: "Guide", path: adminPaths.help, Icon: BookOpenText },
  { label: "Developer docs", shortLabel: "Docs", path: developerGuideHref(), Icon: Code2 },
];

export function AdminNavigation({ thread, collapsed = false }: { thread?: string; collapsed?: boolean }) {
  const [query, setQuery] = useState("");
  const resolved = resolveAdminLocation(location.pathname, location.search);
  const [selectedTenantId, setSelectedTenantId] = useState<AdminTenant["id"]>(resolved.tenant.id);

  const activeTenant = ADMIN_TENANTS.find((t) => t.id === selectedTenantId) ?? resolved.tenant;
  const isStandaloneDoc = resolved.isStandaloneDoc;

  const normalizedQuery = query.trim().toLowerCase();
  const filtering = !collapsed && normalizedQuery.length > 0;

  const searchMatches = useMemo(() => {
    if (!filtering) return [];
    const results: Array<{ tenantLabel: string; hubLabel: string; label: string; path: string; Icon: NavIcon }> = [];
    for (const tenant of ADMIN_TENANTS) {
      for (const hub of tenant.hubs) {
        for (const tab of hub.tabs) {
          const hay = `${tenant.label} ${hub.label} ${tab.label} ${tab.keywords} ${tab.path}`.toLowerCase();
          if (hay.includes(normalizedQuery)) {
            results.push({
              tenantLabel: tenant.shortLabel,
              hubLabel: hub.label,
              label: tab.label,
              path: tab.path,
              Icon: tab.Icon,
            });
          }
        }
      }
    }
    return results;
  }, [filtering, normalizedQuery]);

  const hrefFor = (path: string) => withThreadParam(path, thread);

  return (
    <nav className="admin-navigation" aria-label="Administration">
      {/* Strict 2-Tenant Mutually Exclusive Switcher */}
      {!collapsed && (
        <div className="admin-tenant-switcher" role="tablist" aria-label="Select tenant domain">
          {ADMIN_TENANTS.map((tenant) => {
            const Icon = tenant.Icon;
            const isActive = activeTenant.id === tenant.id;
            return (
              <a
                key={tenant.id}
                href={tenant.defaultPath}
                role="tab"
                aria-selected={isActive}
                className={"admin-tenant-btn" + (isActive ? " is-active" : "")}
                onClick={() => setSelectedTenantId(tenant.id)}
                title={tenant.tagline}
              >
                <Icon size={14} aria-hidden="true" />
                <span>{tenant.shortLabel}</span>
              </a>
            );
          })}
        </div>
      )}

      {!collapsed && (
        <div className="admin-tenant-banner">
          <span className="admin-tenant-badge">{activeTenant.badge}</span>
          <strong>{activeTenant.label}</strong>
          <small>{activeTenant.tagline}</small>
        </div>
      )}

      {!collapsed && (
        <div className="admin-nav-filter">
          <Search size={13} className="admin-nav-filter-icon" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Quick jump…"
            aria-label="Filter administration pages"
          />
          {query && (
            <button
              type="button"
              className="admin-nav-filter-clear"
              aria-label="Clear filter"
              onClick={() => setQuery("")}
            >
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      <div className="admin-nav-groups">
        {filtering ? (
          searchMatches.length === 0 ? (
            <p className="admin-nav-empty">No matching screens.</p>
          ) : (
            <div className="admin-nav-group-items">
              {searchMatches.map((item) => {
                const Icon = item.Icon;
                return (
                  <a
                    key={`${item.tenantLabel}-${item.path}`}
                    className="rail-link admin-nav-link"
                    href={hrefFor(item.path)}
                  >
                    <Icon size={15} aria-hidden="true" />
                    <span className="rail-label">
                      {item.label} <small className="admin-nav-tenant-hint">· {item.tenantLabel}</small>
                    </span>
                  </a>
                );
              })}
            </div>
          )
        ) : collapsed ? (
          <div className="admin-nav-group-items">
            {activeTenant.hubs.map((hub) => {
              const Icon = hub.Icon;
              const isCurrentHub = !isStandaloneDoc && resolved.hub.id === hub.id;
              return (
                <a
                  key={hub.id}
                  className="rail-link admin-nav-link"
                  href={hrefFor(hub.defaultPath)}
                  aria-current={isCurrentHub ? "page" : undefined}
                  aria-label={hub.label}
                  title={hub.label}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span className="rail-label">{hub.label}</span>
                </a>
              );
            })}
          </div>
        ) : (
          <div className="admin-hub-list">
            <div className="admin-nav-section-title">{activeTenant.shortLabel} Hubs</div>
            {activeTenant.hubs.map((hub) => {
              const Icon = hub.Icon;
              const isCurrentHub = !isStandaloneDoc && resolved.hub.id === hub.id;
              return (
                <a
                  key={hub.id}
                  className={"rail-link admin-hub-link" + (isCurrentHub ? " is-active" : "")}
                  href={hrefFor(hub.defaultPath)}
                  aria-current={isCurrentHub ? "page" : undefined}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span className="admin-hub-copy">
                    <strong>{hub.label}</strong>
                    <small>{hub.tabs.length > 1 ? `${hub.tabs.length} views` : "Chat-first studio"}</small>
                  </span>
                </a>
              );
            })}
          </div>
        )}
      </div>

      {!filtering && (
        <div className="admin-nav-footer">
          {collapsed ? (
            <>
              <div className="admin-nav-divider" aria-hidden="true" />
              {liveWorkspaces.map(({ label, path, Icon }) => (
                <a key={path} className="rail-link admin-nav-link" href={path} aria-label={label} title={label}>
                  <Icon size={16} aria-hidden="true" />
                  <span className="rail-label">{label}</span>
                </a>
              ))}
              <div className="admin-nav-divider" aria-hidden="true" />
              {docDestinations.map(({ label, path, Icon }) => (
                <a
                  key={path}
                  className="rail-link admin-nav-link"
                  href={path}
                  aria-current={location.pathname === path ? "page" : undefined}
                  aria-label={label}
                  title={label}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span className="rail-label">{label}</span>
                </a>
              ))}
            </>
          ) : (
            <>
              <div className="admin-nav-section-title">Live Apps</div>
              <div className="admin-workspace-grid">
                {liveWorkspaces.map(({ label, shortLabel, path, Icon }) => (
                  <a key={path} className="admin-workspace-pill" href={path} title={label}>
                    <Icon size={13} aria-hidden="true" />
                    <span>{shortLabel}</span>
                  </a>
                ))}
              </div>
              <div className="admin-docs-footer" aria-label="Documentation">
                {docDestinations.map(({ label, shortLabel, path, Icon }) => (
                  <a
                    key={path}
                    className="admin-doc-link"
                    href={path}
                    aria-current={location.pathname === path ? "page" : undefined}
                    aria-label={label}
                    title={label}
                  >
                    <Icon size={13} aria-hidden="true" />
                    <span>{shortLabel}</span>
                  </a>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </nav>
  );
}

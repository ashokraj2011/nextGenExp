export const adminPaths = {
  tools: "/admin",
  onboarding: "/admin/onboarding",
  agents: "/admin/agents",
  workflows: "/admin/workflows",
  triggers: "/admin/triggers",
  dataModels: "/admin/data-models",
  lineage: "/admin/lineage",
  identity: "/admin/identity",
  system: "/admin/system",
  recommendations: "/admin/recommendations",
  customers: "/admin/customers",
  intents: "/admin/intents",
  builder: "/admin/ui",
  logs: "/admin/logs",
  inspector: "/admin/inspector",
  embed: "/admin/embed",
  architecture: "/admin/architecture",
  help: "/admin/help",
  chat: "/admin/chat",
  gateway: "/admin/gateway",
  senergy: "/admin/senergy",
  sevolve: "/admin/sevolve",
  ucc: "/admin/ucc",
  sfieldStudio: "/admin/sfield-studio",
} as const;

export const isAdminPath = (path: string) => path === adminPaths.tools || path.startsWith("/admin/");
export const approvalChatHref = (id?: string) =>
  adminPaths.chat + "?review=" + encodeURIComponent(id ?? "pending");

export const domainPackIds = ["wealth", "it_ops", "sales_revops"] as const;
export type DomainPackId = typeof domainPackIds[number];

export interface DomainTopic {
  id: string;
  name: string;
  prompt: string;
}

export interface DomainPack {
  id: DomainPackId;
  path: string;
  shortLabel: string;
  label: string;
  subtitle: string;
  actorRole: string;
  guardrailLabel: string;
  composerPlaceholder: string;
  dataSourceLabel: string;
  topics: DomainTopic[];
  quickPrompts: { label: string; prompt: string }[];
}

export const DOMAIN_PACKS: readonly DomainPack[] = [
  {
    id: "wealth",
    path: "/wealth",
    shortLabel: "Brokerage",
    label: "Brokerage",
    subtitle: "Core CEP · Customer 360 · TS + CCRE · NBA",
    actorRole: "Brokerage Client Profile",
    guardrailLabel: "CEP Brokerage Guardrails Active",
    composerPlaceholder: "Ask a question...",
    dataSourceLabel: "Customer 360 (customer-profiles.json)",
    topics: [
      { id: "portfolio", name: "Portfolio", prompt: "Let me know my portfolio summary." },
      { id: "retirement", name: "Retirement", prompt: "I'd like to learn about retirement." },
      { id: "balances", name: "Balances", prompt: "Explain the balance labels." },
    ],
    quickPrompts: [
      { label: "Review portfolio mix", prompt: "Let me know my portfolio summary." },
      { label: "Sell 40% Apple + Tax Harvest", prompt: "I want to sell 40% of my Apple shares" },
      { label: "Model 2-year home plan", prompt: "Show my home-buying goal and savings progress." },
    ],
  },
  {
    id: "it_ops",
    path: "/it-ops",
    shortLabel: "IT Ops",
    label: "IT Operations & SRE",
    subtitle: "Live Incident Store · Rollback Approvals",
    actorRole: "On-Call SRE Commander",
    guardrailLabel: "CEP SRE Change-Control Guardrails Active",
    composerPlaceholder: "Triage an incident, inspect timeline, or request a rollback...",
    dataSourceLabel: "Live Incident Store (incidents.json)",
    topics: [
      { id: "p1-triage", name: "Active P1 Triage", prompt: "Build an IT incident triage dashboard for our active P1 alert" },
      { id: "rollback", name: "Rollback Approvals", prompt: "Show the production rollback approval card for INC-4821" },
      { id: "pagerduty", name: "PagerDuty Webhook (HITL)", prompt: "Invoke PagerDuty connector for INC-4821 escalation" },
      { id: "approvals", name: "Pending Approvals Queue", prompt: "Show pending approvals" },
    ],
    quickPrompts: [
      { label: "Triage P1 · INC-4821", prompt: "Build an IT incident triage dashboard for our active P1 alert" },
      { label: "Invoke PagerDuty (HITL)", prompt: "Invoke PagerDuty connector for INC-4821 escalation" },
      { label: "Show pending approvals", prompt: "Show pending approvals" },
    ],
  },
  {
    id: "sales_revops",
    path: "/revops",
    shortLabel: "RevOps",
    label: "Sales & Revenue Ops",
    subtitle: "Live CRM Deal Desk · Discount Approvals",
    actorRole: "VP Revenue Operations",
    guardrailLabel: "CEP Deal Desk & Pricing Guardrails Active",
    composerPlaceholder: "Review Q4 pipeline, approve a deal discount, or build an action plan...",
    dataSourceLabel: "Live CRM Deal Store (deals.json)",
    topics: [
      { id: "deal-desk", name: "Q4 Deal Desk", prompt: "Build a Q4 deal desk and discount approval dashboard for DEAL-904" },
      { id: "pipeline", name: "Pipeline Breakdown", prompt: "Show a live sales pipeline breakdown and deal table" },
      { id: "map", name: "Mutual Action Plan", prompt: "Build a close-plan timeline for DEAL-904 enterprise renewal" },
      { id: "quote-form", name: "Deal Intake Form", prompt: "Create an enterprise pricing exception intake form" },
    ],
    quickPrompts: [
      { label: "Approve DEAL-904 discount", prompt: "Build a Q4 deal desk and discount approval dashboard for DEAL-904" },
      { label: "Live Q4 pipeline chart", prompt: "Show a live sales pipeline breakdown and deal table" },
      { label: "Enterprise close timeline", prompt: "Build a close-plan timeline for DEAL-904 enterprise renewal" },
    ],
  },
] as const;

export const ACTIVE_CEP_DOMAINS: readonly DomainPack[] = DOMAIN_PACKS.filter((p) => p.id === "wealth");

export function getDomainPack(id: string | null | undefined): DomainPack {
  return DOMAIN_PACKS.find((p) => p.id === id) ?? DOMAIN_PACKS[0];
}

export function domainPackPath(id: DomainPackId): string {
  return getDomainPack(id).path;
}

export function domainPackFromPath(pathname: string): DomainPackId | null {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === "/it-ops") return "it_ops";
  if (clean === "/revops") return "sales_revops";
  if (clean === "/wealth" || clean === "/chat" || clean === "/") return "wealth";
  return null;
}

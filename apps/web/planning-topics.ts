import { ChartPie, GitBranch, GraduationCap, Scale } from "lucide-react";

export const planningTopics = [
  {
    id: "portfolio",
    name: "Portfolio",
    title: "Review your portfolio",
    description: "See your cash, holdings, and allocation.",
    prompt: "Let me know my portfolio summary.",
    Icon: ChartPie,
  },
  {
    id: "prompt-flow",
    name: "Prompt flow",
    title: "Prompt execution flow diagram",
    description: "See how your prompt flows across sfield, senergy, smass, TS, and sphoton.",
    prompt: "Show the flow of my prompt in a diagram.",
    Icon: GitBranch,
  },
  {
    id: "retirement",
    name: "Retirement",
    title: "Learn about retirement",
    description: "Explore the basics of planning for retirement.",
    prompt: "I'd like to learn about retirement.",
    Icon: GraduationCap,
  },
  {
    id: "retirement-accounts", name: "Retirement accounts", title: "Review your retirement accounts",
    description: "See your accounts and check who is named as a beneficiary.", prompt: "Show my retirement accounts.", Icon: GraduationCap,
  },
  {
    id: "balances",
    name: "Balances",
    title: "Understand your balances",
    description: "Compare available and current balance.",
    prompt: "Compare available and current balance.",
    Icon: Scale,
  },
] as const;

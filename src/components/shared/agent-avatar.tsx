import {
  Bot,
  ChartLine,
  Database,
  FileText,
  Globe,
  Mail,
  Search,
  Shield,
  ShoppingCart,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { AgentColor, AgentIcon } from "@/types";

export const AGENT_ICONS: Record<AgentIcon, LucideIcon> = {
  bot: Bot,
  search: Search,
  "shopping-cart": ShoppingCart,
  chart: ChartLine,
  "file-text": FileText,
  globe: Globe,
  mail: Mail,
  shield: Shield,
  database: Database,
  zap: Zap,
};

export const AGENT_COLORS: Record<AgentColor, string> = {
  violet: "bg-violet-500/15 text-violet-300 ring-violet-400/25",
  blue: "bg-blue-500/15 text-blue-300 ring-blue-400/25",
  emerald: "bg-emerald-500/15 text-emerald-300 ring-emerald-400/25",
  amber: "bg-amber-500/15 text-amber-300 ring-amber-400/25",
  rose: "bg-rose-500/15 text-rose-300 ring-rose-400/25",
  cyan: "bg-cyan-500/15 text-cyan-300 ring-cyan-400/25",
};

const SIZES = {
  xs: "size-5 rounded-md [&_svg]:size-3",
  sm: "size-7 rounded-lg [&_svg]:size-3.5",
  md: "size-9 rounded-lg [&_svg]:size-4",
  lg: "size-12 rounded-xl [&_svg]:size-5",
};

export function AgentAvatar({
  icon,
  color,
  size = "md",
  className,
}: {
  icon: AgentIcon;
  color: AgentColor;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const Icon = AGENT_ICONS[icon] ?? Bot;
  return (
    <span className={cn("inline-flex shrink-0 items-center justify-center ring-1 ring-inset", AGENT_COLORS[color], SIZES[size], className)}>
      <Icon />
    </span>
  );
}

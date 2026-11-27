import {
  Bot,
  ChartLine,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  MessagesSquare,
  MonitorPlay,
  Plug,
  RotateCcwClock,
  Settings,
  Users,
  Workflow,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
  /** Custom active matcher; defaults to prefix match on `href`. */
  match?: (pathname: string) => boolean;
}

export interface NavSection {
  label: string;
  items: NavItem[];
}

const SETTINGS_SUBPAGES = ["/dashboard/settings", "/dashboard/settings/profile", "/dashboard/settings/notifications", "/dashboard/settings/security", "/dashboard/settings/usage"];

export const NAV_SECTIONS: NavSection[] = [
  {
    label: "Workspace",
    items: [
      { title: "Overview", href: "/dashboard", icon: LayoutDashboard, match: (p) => p === "/dashboard" },
      { title: "Chat", href: "/dashboard/chat", icon: MessagesSquare },
      { title: "Agents", href: "/dashboard/agents", icon: Bot },
      { title: "Tasks", href: "/dashboard/tasks", icon: ListChecks },
      { title: "Workflows", href: "/dashboard/workflows", icon: Workflow },
      { title: "Browser Sessions", href: "/dashboard/sessions", icon: MonitorPlay },
    ],
  },
  {
    label: "Management",
    items: [
      { title: "Integrations", href: "/dashboard/integrations", icon: Plug },
      { title: "API Keys", href: "/dashboard/api-keys", icon: KeyRound },
      { title: "Execution History", href: "/dashboard/history", icon: RotateCcwClock },
      { title: "Usage & Analytics", href: "/dashboard/analytics", icon: ChartLine },
    ],
  },
  {
    label: "Settings",
    items: [
      { title: "General Settings", href: "/dashboard/settings", icon: Settings, match: (p) => SETTINGS_SUBPAGES.includes(p) },
      { title: "Team & Members", href: "/dashboard/settings/team", icon: Users },
    ],
  },
];

export const ALL_NAV_ITEMS = NAV_SECTIONS.flatMap((s) => s.items);

export function isNavItemActive(item: NavItem, pathname: string): boolean {
  if (item.match) return item.match(pathname);
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

/** Human labels for static path segments used in breadcrumbs. */
export const SEGMENT_LABELS: Record<string, string> = {
  dashboard: "Overview",
  chat: "Chat",
  agents: "Agents",
  tasks: "Tasks",
  workflows: "Workflows",
  sessions: "Browser Sessions",
  integrations: "Integrations",
  "api-keys": "API Keys",
  history: "Execution History",
  analytics: "Usage & Analytics",
  settings: "Settings",
  team: "Team & Members",
  profile: "Profile",
  notifications: "Notifications",
  security: "Security",
  usage: "Usage limits",
  new: "New",
  edit: "Edit",
};

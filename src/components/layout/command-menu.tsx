"use client";

import { Bot, KeyRound, ListChecks, MonitorPlay, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { AgentAvatar } from "@/components/shared/agent-avatar";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { useAgents } from "@/hooks/api/use-agents";
import { useSessions } from "@/hooks/api/use-sessions";
import { useTasks } from "@/hooks/api/use-tasks";
import { useUiStore } from "@/stores/ui-store";
import { ALL_NAV_ITEMS } from "./nav-config";

/** Global search / command palette (⌘K). */
export function CommandMenu() {
  const open = useUiStore((s) => s.commandOpen);
  const setOpen = useUiStore((s) => s.setCommandOpen);
  const router = useRouter();
  const { data: agents = [] } = useAgents();
  const { data: tasks } = useTasks({ pageSize: 8 });
  const { data: sessions = [] } = useSessions();
  const liveSessions = sessions.filter((s) => s.status === "live" || s.status === "paused" || s.status === "takeover");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // `key` is undefined on some synthetic keydowns (e.g. Chrome autofill).
      if (typeof e.key === "string" && e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen(!useUiStore.getState().commandOpen);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  return (
    <CommandDialog open={open} onOpenChange={setOpen} title="Search" description="Search agents, tasks, sessions and pages">
      <Command>
      <CommandInput placeholder="Search agents, tasks, pages…" />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>
        <CommandGroup heading="Quick actions">
          <CommandItem onSelect={() => go("/dashboard/agents/new")}>
            <Plus /> Create agent
          </CommandItem>
          <CommandItem onSelect={() => go("/dashboard/tasks/new")}>
            <ListChecks /> Create task
          </CommandItem>
          <CommandItem onSelect={() => go("/dashboard/api-keys")}>
            <KeyRound /> Connect LLM provider
          </CommandItem>
        </CommandGroup>
        {liveSessions.length > 0 && (
          <CommandGroup heading="Live sessions">
            {liveSessions.map((s) => (
              <CommandItem key={s.id} value={`session ${s.pageTitle} ${s.currentUrl}`} onSelect={() => go(`/dashboard/sessions/${s.id}`)}>
                <MonitorPlay /> <span className="truncate">{s.pageTitle}</span>
                <CommandShortcut>{s.status}</CommandShortcut>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        <CommandGroup heading="Agents">
          {agents.map((a) => (
            <CommandItem key={a.id} value={`agent ${a.name}`} onSelect={() => go(`/dashboard/agents/${a.id}`)}>
              <AgentAvatar icon={a.icon} color={a.color} size="xs" />
              <span className="truncate">{a.name}</span>
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading="Recent tasks">
          {(tasks?.items ?? []).map((t) => (
            <CommandItem
              key={t.id}
              value={`task ${t.name} ${t.id}`}
              onSelect={() => go(t.lastExecutionId ? `/dashboard/history/${t.lastExecutionId}` : `/dashboard/tasks`)}
            >
              <ListChecks /> <span className="truncate">{t.name}</span>
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="Pages">
          {ALL_NAV_ITEMS.map((item) => (
            <CommandItem key={item.href} value={`page ${item.title}`} onSelect={() => go(item.href)}>
              <item.icon /> {item.title}
            </CommandItem>
          ))}
          <CommandItem value="page create agent builder" onSelect={() => go("/dashboard/agents/new")}>
            <Bot /> Agent builder
          </CommandItem>
        </CommandGroup>
      </CommandList>
      </Command>
    </CommandDialog>
  );
}

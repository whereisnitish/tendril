"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  FlaskConical,
  History,
  MessageSquare,
  MonitorPlay,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/components/auth/auth-provider";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { backendKeys, useBackend } from "@/hooks/backend/use-backend";
import {
  useBackendAgents,
  useConversation,
  useCreateConversation,
  useRunControl,
  useRunEvents,
  useSendMessage,
  useUpdateConversation,
} from "@/hooks/backend/use-chat";
import { useRunStream } from "@/hooks/backend/use-run-stream";
import { backendEnabled } from "@/lib/backend/client";
import type { BackendAgent } from "@/lib/backend/types";
import { isRunActive } from "@/lib/backend/types";
import { cn } from "@/lib/utils";
import { AgentPicker } from "./agent-picker";
import { AgentSetupDialog } from "./agent-setup-dialog";
import { BrowserPanel } from "./browser-panel";
import { ChatTurn } from "./chat-turn";
import { Composer } from "./composer";
import { ConversationList } from "./conversation-list";
import { buildRunView } from "./run-model";

const SUGGESTIONS = [
  "Go to news.ycombinator.com and list the top 10 stories with their links",
  "Find the current price of the iPhone 16 on apple.com",
  "Search Wikipedia for “web scraping” and summarise the first section",
  "Collect the titles and prices of the first 5 books on books.toscrape.com as a table",
];

const LAST_AGENT_KEY = "tendril:chat:last-agent";

function readLastAgent(): string | null {
  try {
    return localStorage.getItem(LAST_AGENT_KEY);
  } catch {
    return null;
  }
}

function rememberAgent(id: string) {
  try {
    localStorage.setItem(LAST_AGENT_KEY, id);
  } catch {
    // storage unavailable (private mode): fine
  }
}

function Unavailable() {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="max-w-md space-y-3 text-center">
        <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
          <FlaskConical className="size-5" />
        </div>
        <h1 className="text-lg font-semibold">Chat needs the backend</h1>
        <p className="text-sm text-muted-foreground">
          Chat runs real agents in real browsers through the API. Set{" "}
          <code className="rounded bg-muted px-1 text-xs">BACKEND_API_URL</code>
          ,{" "}
          <code className="rounded bg-muted px-1 text-xs">
            NEXT_PUBLIC_API_BASE_URL
          </code>{" "}
          and{" "}
          <code className="rounded bg-muted px-1 text-xs">
            NEXT_PUBLIC_WS_URL
          </code>
          , then restart the app.
        </p>
        <Button variant="outline" asChild>
          <Link href="/dashboard">Back to overview</Link>
        </Button>
      </div>
    </div>
  );
}

function NoAgents({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="max-w-sm space-y-3 text-center">
        <div className="mx-auto flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Bot className="size-5" />
        </div>
        <h2 className="text-lg font-semibold">Set up your first agent</h2>
        <p className="text-sm text-muted-foreground">
          Pick an AI model and add its API key. Then just tell the agent what to
          do. You&apos;ll watch it work in a real browser.
        </p>
        <Button onClick={onCreate}>
          <Sparkles /> Create an agent
        </Button>
      </div>
    </div>
  );
}

export function ChatView() {
  const { status: authStatus } = useAuth();
  if (authStatus === "loading") return <ChatSkeleton />;
  if (!backendEnabled) return <Unavailable />;
  return <Chat />;
}

export function ChatSkeleton() {
  return (
    <div className="grid h-full gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="flex flex-col gap-3">
        <Skeleton className="h-9 w-56" />
        <Skeleton className="flex-1" />
        <Skeleton className="h-14" />
      </div>
      <Skeleton className="hidden lg:block" />
    </div>
  );
}

function Chat() {
  const router = useRouter();
  const params = useSearchParams();
  const conversationId = params.get("c");
  const qc = useQueryClient();
  const { workspaceId } = useBackend();

  const agents = useBackendAgents();
  const conversation = useConversation(conversationId);
  const createConversation = useCreateConversation();
  const updateConversation = useUpdateConversation();
  const sendMessage = useSendMessage();
  const control = useRunControl();

  const [draft, setDraft] = useState("");
  const [draftAgentId, setDraftAgentId] = useState<string | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<"chat" | "browser">("chat");

  const usableAgents = useMemo(
    () => (agents.data ?? []).filter((a) => a.status !== "archived"),
    [agents.data],
  );
  const agentsById = useMemo(
    () => new Map((agents.data ?? []).map((a) => [a.id, a])),
    [agents.data],
  );

  // Which agent the next message goes to.
  const requestedAgent = params.get("agent");
  const defaultAgentId = useMemo(() => {
    const remembered = requestedAgent ?? readLastAgent();
    const active = usableAgents.filter((a) => a.status !== "paused");
    return (active.find((a) => a.id === remembered) ?? active[0])?.id ?? null;
  }, [usableAgents, requestedAgent]);
  const selectedAgentId =
    (conversationId ? conversation.data?.agentId : null) ??
    draftAgentId ??
    defaultAgentId;
  const selectedAgent = selectedAgentId
    ? agentsById.get(selectedAgentId)
    : undefined;

  const turns = useMemo(
    () => conversation.data?.turns ?? [],
    [conversation.data],
  );
  const lastTurn = turns.at(-1);
  const lastExec = lastTurn?.execution ?? null;
  const streamingId =
    lastExec && isRunActive(lastExec.status) ? lastExec.id : null;

  const onTerminal = useCallback(() => {
    void qc.invalidateQueries({
      queryKey: backendKeys.conversations(workspaceId),
    });
    if (conversationId)
      void qc.invalidateQueries({
        queryKey: backendKeys.conversation(workspaceId, conversationId),
      });
  }, [qc, workspaceId, conversationId]);
  const stream = useRunStream(streamingId, { onTerminal });
  const liveRun = useMemo(
    () =>
      streamingId
        ? buildRunView(stream.events, lastExec?.status ?? null)
        : null,
    [streamingId, stream.events, lastExec?.status],
  );

  // After a run ends, the side screen shows that run's last page.
  const pastEvents = useRunEvents(
    lastExec?.id ?? "none",
    !!lastExec && !streamingId,
  );
  const pastRun = useMemo(
    () =>
      pastEvents.data && lastExec && !streamingId
        ? buildRunView(pastEvents.data, lastExec.status)
        : null,
    [pastEvents.data, lastExec, streamingId],
  );
  const panelRun = liveRun ?? pastRun;
  const busy =
    !!streamingId && isRunActive(liveRun?.status ?? lastExec?.status);

  // Leaving or reloading the page closes this chat's kept browser (otherwise it
  // closes after being idle). A beacon still gets out while the page unloads.
  const keptOpen = !!conversation.data?.browser;
  useEffect(() => {
    if (!conversationId || !keptOpen) return;
    const release = (e: PageTransitionEvent) => {
      if (e.persisted) return; // kept in the back/forward cache: the page may come back
      navigator.sendBeacon(
        "/api/chat/release-browser",
        new Blob([JSON.stringify({ conversationId, workspaceId })], { type: "application/json" }),
      );
    };
    window.addEventListener("pagehide", release);
    return () => window.removeEventListener("pagehide", release);
  }, [conversationId, workspaceId, keptOpen]);

  // Keep the newest content in view while the user is near the bottom.
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [turns.length, liveRun?.steps.length, liveRun?.status, liveRun?.awaiting]);

  const selectConversation = (id: string | null) => {
    setHistoryOpen(false);
    setDraft("");
    pinned.current = true;
    router.replace(id ? `/dashboard/chat?c=${id}` : "/dashboard/chat", {
      scroll: false,
    });
  };

  const chooseAgent = (id: string) => {
    rememberAgent(id);
    if (conversationId && conversation.data) {
      updateConversation.mutate(
        { id: conversationId, agentId: id },
        { onError: (err) => toast.error(err.message) },
      );
    } else {
      setDraftAgentId(id);
    }
  };

  const send = async (content: string) => {
    const text = content.trim();
    if (!text) return;
    if (!selectedAgentId) {
      setSetupOpen(true);
      return;
    }
    pinned.current = true;
    try {
      let id = conversationId;
      if (!id) {
        const conv = await createConversation.mutateAsync({
          agentId: selectedAgentId,
        });
        id = conv.id;
        // Seed the cache so the new chat renders without a loading flash.
        qc.setQueryData(backendKeys.conversation(workspaceId, id), {
          ...conv,
          turns: [],
        });
        router.replace(`/dashboard/chat?c=${id}`, { scroll: false });
      }
      await sendMessage.mutateAsync({
        conversationId: id,
        content: text,
        agentId: selectedAgentId,
        idempotencyKey: crypto.randomUUID(),
      });
      setDraft("");
      setMobileTab("chat");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Couldn't send the message",
      );
    }
  };

  const stop = () => {
    if (!lastExec) return;
    control.mutate(
      { executionId: lastExec.id, action: "stop" },
      {
        onSuccess: () => toast.success("Stopping the agent"),
        onError: (err) => toast.error(err.message),
      },
    );
  };

  const onAgentCreated = (agent: BackendAgent) => {
    toast.success(`${agent.name} is ready`);
    chooseAgent(agent.id);
  };

  const sending = createConversation.isPending || sendMessage.isPending;
  const noAgents = agents.isSuccess && usableAgents.length === 0;

  const chatColumn = (
    <section aria-label="Chat" className="flex h-full min-h-0 flex-col">
      {/* Header */}
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <Button
          variant="ghost"
          size="icon-sm"
          className="xl:hidden"
          aria-label="Open chat history"
          onClick={() => setHistoryOpen(true)}
        >
          <History />
        </Button>
        {agents.isPending ? (
          <Skeleton className="h-8 w-48" />
        ) : (
          <AgentPicker
            agents={usableAgents}
            value={selectedAgentId}
            onChange={chooseAgent}
            onCreate={() => setSetupOpen(true)}
            disabled={busy}
          />
        )}
        <h1 className="ml-1 hidden min-w-0 flex-1 truncate text-sm text-muted-foreground sm:block">
          {conversation.data?.title ?? (conversationId ? "" : "New chat")}
        </h1>
      </div>

      {/* Messages */}
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {noAgents ? (
          <NoAgents onCreate={() => setSetupOpen(true)} />
        ) : conversationId && conversation.isPending ? (
          <div className="space-y-6 p-4">
            <Skeleton className="ml-auto h-10 w-2/3" />
            <Skeleton className="h-24 w-3/4" />
          </div>
        ) : conversationId && conversation.isError ? (
          <div className="p-6 text-center text-sm text-muted-foreground">
            This chat couldn&apos;t be loaded.{" "}
            <button
              type="button"
              className="underline"
              onClick={() => selectConversation(null)}
            >
              Start a new one
            </button>
          </div>
        ) : turns.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-5 p-6 text-center">
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold">
                What should {selectedAgent?.name ?? "the agent"} do?
              </h2>
              <p className="max-w-md text-sm text-muted-foreground">
                Describe a task in plain words: research, scraping, filling
                forms, checking prices. You&apos;ll watch it happen live in the
                agent&apos;s browser.
              </p>
            </div>
            <div className="grid w-full max-w-xl gap-2 sm:grid-cols-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setDraft(s)}
                  className="rounded-xl border bg-card/60 px-3 py-2.5 text-left text-xs text-muted-foreground transition-colors hover:border-ring/40 hover:text-foreground"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-8 px-4 py-6">
            {turns.map((turn, i) => (
              <ChatTurn
                key={turn.id}
                turn={turn}
                agent={turn.agentId ? agentsById.get(turn.agentId) : undefined}
                live={
                  i === turns.length - 1 && turn.execution?.id === streamingId
                    ? liveRun
                    : null
                }
                onRetry={
                  i === turns.length - 1 ? (c) => void send(c) : undefined
                }
                retryDisabled={busy || sending}
              />
            ))}
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="mx-auto w-full max-w-3xl px-3 pt-1 pb-3">
        <Composer
          value={draft}
          onChange={setDraft}
          onSend={() => void send(draft)}
          onStop={stop}
          busy={busy}
          sending={sending}
          disabled={noAgents || agents.isPending}
          placeholder={
            busy
              ? `${selectedAgent?.name ?? "The agent"} is working… you can stop it, or wait to send the next message`
              : undefined
          }
        />
        <p className="mt-1.5 px-2 text-center text-[11px] text-muted-foreground">
          Agents act on real websites. Sensitive steps like purchases or form
          submissions wait for your approval.
        </p>
      </div>
    </section>
  );

  const mobileSwitch = (
    <div
      className="flex items-center gap-1 border-b px-3 py-1.5 lg:hidden"
      role="tablist"
      aria-label="View"
    >
      {(
        [
          ["chat", "Chat", MessageSquare],
          ["browser", "Browser", MonitorPlay],
        ] as const
      ).map(([id, label, Icon]) => (
        <Button
          key={id}
          role="tab"
          aria-selected={mobileTab === id}
          variant={mobileTab === id ? "secondary" : "ghost"}
          size="sm"
          className="relative flex-1"
          onClick={() => setMobileTab(id)}
        >
          <Icon /> {label}
          {id === "browser" && busy && (
            <span
              className="size-1.5 rounded-full bg-success"
              aria-label="live"
            />
          )}
        </Button>
      ))}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {mobileSwitch}
      <div className="grid min-h-0 flex-1 xl:grid-cols-[15rem_minmax(0,1fr)_minmax(0,1.15fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <aside
          aria-label="Chats"
          className="hidden min-h-0 border-r xl:block"
        >
          <ConversationList
            activeId={conversationId}
            onSelect={selectConversation}
            onNew={() => selectConversation(null)}
          />
        </aside>
        <div
          className={cn(
            "min-h-0",
            mobileTab === "browser" && "hidden lg:block",
          )}
        >
          {chatColumn}
        </div>
        <div
          className={cn(
            "min-h-0 p-3 lg:pl-0",
            mobileTab === "chat" && "hidden lg:block",
          )}
        >
          <BrowserPanel
            executionId={streamingId ?? lastExec?.id ?? null}
            run={panelRun}
            agentName={selectedAgent?.name}
            kept={conversation.data?.browser ?? null}
            conversationId={conversationId}
          />
        </div>

        <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
          <SheetContent side="left" className="w-72 p-0">
            <SheetTitle className="sr-only">Chat history</SheetTitle>
            <SheetDescription className="sr-only">
              Your previous chats
            </SheetDescription>
            <div className="h-full pt-10">
              <ConversationList
                activeId={conversationId}
                onSelect={selectConversation}
                onNew={() => selectConversation(null)}
              />
            </div>
          </SheetContent>
        </Sheet>
        <AgentSetupDialog
          open={setupOpen}
          onOpenChange={setSetupOpen}
          onCreated={onAgentCreated}
        />
      </div>
    </div>
  );
}

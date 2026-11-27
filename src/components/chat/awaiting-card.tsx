"use client";

import { Hand, LoaderCircle, MessageCircleQuestion, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useRunControl } from "@/hooks/backend/use-chat";
import type { Awaiting } from "@/lib/backend/types";

const CATEGORY_LABEL: Record<string, string> = {
  purchase: "make a purchase",
  submit: "submit a form",
  delete: "delete something",
  message: "send a message",
  account_settings: "change account settings",
};

function Details({ awaiting }: { awaiting: Awaiting }) {
  const args = Object.entries(awaiting.arguments ?? {}).filter(([k]) => k !== "ref");
  if (!awaiting.tool && args.length === 0) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md bg-background/60 px-3 py-2 font-mono text-[11px]">
      {awaiting.tool && (
        <>
          <dt className="text-muted-foreground">action</dt>
          <dd className="truncate">{awaiting.tool.replace(/^browser_/, "")}</dd>
        </>
      )}
      {args.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="break-all">{typeof v === "string" ? v : JSON.stringify(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The agent is blocked on a person: either it asked for help (answer in words,
 * or take over the browser), or it wants to do something sensitive (approve/reject).
 */
export function AwaitingCard({ executionId, awaiting, agentName, canTakeOver }: { executionId: string; awaiting: Awaiting; agentName: string; canTakeOver: boolean }) {
  const control = useRunControl();
  const [reply, setReply] = useState("");
  const isHelp = awaiting.category === "help";
  const isCheck = awaiting.category === "verification";

  const act = (action: "approve" | "reject" | "takeover", reason?: string) =>
    control.mutate(
      { executionId, action, reason: reason?.trim() || undefined },
      {
        onSuccess: () =>
          toast.success(action === "takeover" ? "You have control of the browser" : action === "approve" ? (isHelp ? "Reply sent" : "Approved") : "Rejected"),
        onError: (err) => toast.error(err.message),
      },
    );

  return (
    <div role="alert" className="space-y-3 rounded-lg border border-warning/30 bg-warning/5 p-3">
      <div className="flex items-start gap-2.5">
        {isHelp ? <MessageCircleQuestion className="mt-0.5 size-4 shrink-0 text-warning" /> : <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" />}
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-medium">
            {isHelp
              ? `${agentName} needs your help`
              : isCheck
                ? "The site is asking for a human check"
                : `${agentName} wants to ${CATEGORY_LABEL[awaiting.category] ?? "do something that needs approval"}`}
          </p>
          {awaiting.reason && <p className="text-sm text-muted-foreground">{awaiting.reason}</p>}
        </div>
      </div>
      {!isHelp && !isCheck && <Details awaiting={awaiting} />}

      {isCheck ? (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Agents don&apos;t solve CAPTCHAs. Take control, complete the check in the browser panel, then hand control back.</p>
          <div className="flex flex-wrap items-center gap-2">
            {canTakeOver && (
              <Button size="sm" disabled={control.isPending} onClick={() => act("takeover")}>
                <Hand /> Take control
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={control.isPending} onClick={() => act("approve", "I completed the check.")}>
              I&apos;ve done it, continue
            </Button>
            <Button size="sm" variant="ghost" disabled={control.isPending} onClick={() => act("reject")}>
              Skip
            </Button>
          </div>
        </div>
      ) : isHelp ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (reply.trim()) act("approve", reply);
          }}
        >
          <Textarea
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            placeholder="Reply to the agent…"
            rows={2}
            maxLength={2000}
            className="min-h-0 resize-none bg-background/60 text-sm"
            aria-label={`Reply to ${agentName}`}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (reply.trim()) act("approve", reply);
              }
            }}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={!reply.trim() || control.isPending}>
              {control.isPending && <LoaderCircle className="animate-spin" />}
              Send reply
            </Button>
            {canTakeOver && (
              <Button type="button" size="sm" variant="outline" disabled={control.isPending} onClick={() => act("takeover")}>
                <Hand /> Do it myself in the browser
              </Button>
            )}
            <Button type="button" size="sm" variant="ghost" disabled={control.isPending} onClick={() => act("approve", "Continue without my input.")}>
              Continue without answering
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={control.isPending} onClick={() => act("approve")}>
            {control.isPending && <LoaderCircle className="animate-spin" />}
            Approve
          </Button>
          <Button size="sm" variant="outline" disabled={control.isPending} onClick={() => act("reject")}>
            Reject
          </Button>
          {canTakeOver && (
            <Button size="sm" variant="ghost" disabled={control.isPending} onClick={() => act("takeover")}>
              <Hand /> Take control
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

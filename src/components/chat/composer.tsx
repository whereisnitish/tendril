"use client";

import { ArrowUp, LoaderCircle, Square } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface ComposerProps {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onStop?: () => void;
  /** An agent run is in progress (sending is disabled; Stop is offered). */
  busy: boolean;
  sending: boolean;
  disabled?: boolean;
  placeholder?: string;
}

export function Composer({ value, onChange, onSend, onStop, busy, sending, disabled, placeholder }: ComposerProps) {
  const ref = useRef<HTMLTextAreaElement>(null);

  // Grow with the content up to a limit.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [value]);

  const canSend = !busy && !sending && !disabled && value.trim().length > 0;
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (canSend) onSend();
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (canSend) onSend();
      }}
      className={cn(
        "flex items-end gap-2 rounded-2xl border bg-card p-2 shadow-sm transition-colors focus-within:border-ring/60",
        disabled && "opacity-60",
      )}
    >
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        rows={1}
        maxLength={8000}
        disabled={disabled}
        placeholder={placeholder ?? "Tell the agent what to do on the web…"}
        aria-label="Message"
        className="max-h-[200px] min-h-9 flex-1 resize-none bg-transparent px-2 py-2 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
      />
      {busy && onStop ? (
        <Button type="button" size="icon" variant="outline" onClick={onStop} aria-label="Stop the agent" className="size-9 shrink-0 rounded-xl">
          <Square className="size-3.5 fill-current" />
        </Button>
      ) : (
        <Button type="submit" size="icon" disabled={!canSend} aria-label="Send" className="size-9 shrink-0 rounded-xl">
          {sending ? <LoaderCircle className="animate-spin" /> : <ArrowUp />}
        </Button>
      )}
    </form>
  );
}

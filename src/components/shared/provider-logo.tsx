import { cn } from "@/lib/utils";
import type { LLMProviderId } from "@/types";

/**
 * Neutral monogram marks for each provider. Swap for official logo assets
 * (respecting each provider's brand guidelines) before going to production.
 */
const MARKS: Record<LLMProviderId, { label: string; className: string }> = {
  openai: { label: "OA", className: "bg-emerald-500/15 text-emerald-300 ring-emerald-400/25" },
  anthropic: { label: "An", className: "bg-orange-500/15 text-orange-300 ring-orange-400/25" },
  gemini: { label: "Ge", className: "bg-sky-500/15 text-sky-300 ring-sky-400/25" },
  openrouter: { label: "OR", className: "bg-indigo-500/15 text-indigo-300 ring-indigo-400/25" },
  ollama: { label: "Ol", className: "bg-zinc-500/20 text-zinc-200 ring-zinc-400/25" },
};

const SIZES = {
  xs: "size-4 rounded text-[8px]",
  sm: "size-6 rounded-md text-[10px]",
  md: "size-8 rounded-lg text-xs",
  lg: "size-10 rounded-xl text-sm",
};

export function ProviderLogo({
  provider,
  size = "sm",
  className,
}: {
  provider: LLMProviderId;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const mark = MARKS[provider];
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-semibold tracking-tight ring-1 ring-inset",
        mark.className,
        SIZES[size],
        className,
      )}
    >
      {mark.label}
    </span>
  );
}

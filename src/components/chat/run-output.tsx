"use client";

import { Check, Copy } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import type { RunOutput } from "@/lib/backend/types";

/** Small RFC-4180-ish CSV parser (quotes, escaped quotes, newlines in quotes). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ""));
}

const URL_RE = /(https?:\/\/[^\s<>"')\]]+)/g;

/** Plain text with clickable links. Output comes from web pages, so it is never rendered as HTML. */
function LinkedText({ text }: { text: string }) {
  const parts = text.split(URL_RE);
  return (
    <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline underline-offset-2 hover:text-primary/80">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </p>
  );
}

function toText(content: unknown): string {
  return typeof content === "string" ? content : JSON.stringify(content, null, 2);
}

export function RunOutputView({ output }: { output: RunOutput }) {
  const [copied, setCopied] = useState(false);
  const text = toText(output.content);
  const table = useMemo(() => (output.format === "csv" && typeof output.content === "string" ? parseCsv(output.content) : null), [output]);
  const json = output.format === "json" || output.format === "structured";

  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="space-y-2">
      {output.summary && output.summary.trim() !== text.trim() && <p className="text-sm text-muted-foreground">{output.summary}</p>}
      <div className="group/out relative rounded-lg border bg-background/50">
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={() => void copy()}
          aria-label={copied ? "Copied" : "Copy result"}
          className="absolute top-1.5 right-1.5 opacity-0 transition-opacity group-hover/out:opacity-100 focus-visible:opacity-100"
        >
          {copied ? <Check /> : <Copy />}
        </Button>
        {table && table.length > 1 ? (
          <div className="max-h-96 overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-muted">
                <tr>
                  {table[0].map((h, i) => (
                    <th key={i} className="px-3 py-2 font-medium whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {table.slice(1).map((r, i) => (
                  <tr key={i}>
                    {r.map((v, j) => (
                      <td key={j} className="px-3 py-1.5 align-top">
                        {v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : json ? (
          <pre className="max-h-96 overflow-auto p-3 font-mono text-xs leading-relaxed">{text}</pre>
        ) : (
          <div className="max-h-[28rem] overflow-auto p-3 pr-9">
            <LinkedText text={text} />
          </div>
        )}
      </div>
    </div>
  );
}

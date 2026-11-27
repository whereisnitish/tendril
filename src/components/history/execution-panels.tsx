"use client";

import { Copy, Download, FileX } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ArtifactImage } from "@/components/shared/artifact-image";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { toolLabel } from "@/lib/catalog";
import { formatTime, hostname } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Execution, LogEntry, LogLevel, Screenshot, ToolCall } from "@/types";
import { downloadOutput, parseCsv } from "./download";

/* ---------------------------------------------------------------- Tool calls */

export function ToolCallsTable({ calls }: { calls: ToolCall[] }) {
  if (calls.length === 0) return <p className="py-8 text-center text-sm text-muted-foreground">No tool calls were made in this run.</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Tool</TableHead>
          <TableHead>Arguments</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="text-right">Duration</TableHead>
          <TableHead className="hidden md:table-cell">Result</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {calls.map((c) => (
          <TableRow key={c.id}>
            <TableCell>
              <div className="text-sm font-medium">{toolLabel(c.tool)}</div>
              <div className="font-mono text-[11px] text-muted-foreground">
                {c.tool} · {formatTime(c.timestamp)}
              </div>
            </TableCell>
            <TableCell className="max-w-[22rem]">
              <code className="block truncate font-mono text-xs text-muted-foreground" title={JSON.stringify(c.args)}>
                {JSON.stringify(c.args)}
              </code>
            </TableCell>
            <TableCell>
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 text-xs font-medium",
                  c.status === "success" ? "text-success" : c.status === "error" ? "text-destructive" : "text-muted-foreground",
                )}
              >
                <span className={cn("size-1.5 rounded-full", c.status === "success" ? "bg-success" : c.status === "error" ? "bg-destructive" : "bg-muted-foreground")} />
                {c.status === "success" ? "Success" : c.status === "error" ? "Error" : "Pending"}
              </span>
            </TableCell>
            <TableCell className="text-right font-mono text-xs text-muted-foreground tabular-nums">{c.durationMs}ms</TableCell>
            <TableCell className="hidden max-w-[16rem] truncate text-xs text-muted-foreground md:table-cell">{c.result ?? "—"}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/* --------------------------------------------------------------- Screenshots */

export function ScreenshotGrid({ screenshots, onOpen }: { screenshots: Screenshot[]; onOpen: (s: Screenshot) => void }) {
  if (screenshots.length === 0) return <p className="py-8 text-center text-sm text-muted-foreground">No screenshots were captured in this run.</p>;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {screenshots.map((s) => (
        <button
          key={s.id}
          type="button"
          onClick={() => onOpen(s)}
          className="group overflow-hidden rounded-lg text-left ring-1 ring-foreground/10 outline-none hover:ring-primary/40 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArtifactImage artifactId={s.id} alt={s.title} className="aspect-[16/10] w-full" />
          <span className="block truncate px-2 py-1.5 text-xs text-muted-foreground group-hover:text-foreground">{s.title}</span>
        </button>
      ))}
    </div>
  );
}

export function ScreenshotDialog({ shot, onClose }: { shot: Screenshot | null; onClose: () => void }) {
  return (
    <Dialog open={shot !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {shot?.title}
          </DialogTitle>
          <DialogDescription className="truncate font-mono text-xs">
            {shot ? `${shot.url} · ${formatTime(shot.timestamp)}` : ""}
          </DialogDescription>
        </DialogHeader>
        {shot && (
          <div className="overflow-hidden rounded-lg ring-1 ring-foreground/10">
            <div className="flex items-center gap-1.5 border-b bg-muted/40 px-3 py-2">
              <span className="size-2.5 rounded-full bg-foreground/15" />
              <span className="size-2.5 rounded-full bg-foreground/15" />
              <span className="size-2.5 rounded-full bg-foreground/15" />
              <span className="ml-3 truncate rounded bg-background/60 px-2 py-0.5 font-mono text-[11px] text-muted-foreground">{shot.url ? hostname(shot.url) : "—"}</span>
            </div>
            <ArtifactImage artifactId={shot.id} alt={shot.title} className="max-h-[70vh] w-full" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ---------------------------------------------------------------------- Logs */

const LEVEL_CLASS: Record<LogLevel, string> = {
  debug: "text-muted-foreground/70",
  info: "text-info",
  warn: "text-warning",
  error: "text-destructive",
};

export function LogsPanel({ logs }: { logs: LogEntry[] }) {
  const [level, setLevel] = useState<LogLevel | "all">("all");
  const visible = useMemo(() => (level === "all" ? logs : logs.filter((l) => l.level === level)), [logs, level]);
  const counts = useMemo(() => {
    const c: Record<LogLevel, number> = { debug: 0, info: 0, warn: 0, error: 0 };
    logs.forEach((l) => (c[l.level] += 1));
    return c;
  }, [logs]);

  const copy = async () => {
    const text = visible.map((l) => `${l.timestamp} [${l.level.toUpperCase()}] (${l.source}) ${l.message}`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`Copied ${visible.length} log lines`);
    } catch {
      toast.error("Clipboard access was blocked by the browser");
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup type="single" size="sm" variant="outline" spacing={0} value={level} onValueChange={(v) => v && setLevel(v as LogLevel | "all")} aria-label="Filter logs by level">
          <ToggleGroupItem value="all">All {logs.length}</ToggleGroupItem>
          <ToggleGroupItem value="info">Info {counts.info}</ToggleGroupItem>
          <ToggleGroupItem value="warn">Warn {counts.warn}</ToggleGroupItem>
          <ToggleGroupItem value="error">Error {counts.error}</ToggleGroupItem>
          <ToggleGroupItem value="debug">Debug {counts.debug}</ToggleGroupItem>
        </ToggleGroup>
        <Button variant="outline" size="sm" onClick={copy} disabled={visible.length === 0}>
          <Copy /> Copy logs
        </Button>
      </div>
      <div className="scrollbar-thin max-h-[28rem] overflow-auto rounded-lg border bg-background/60 p-3 font-mono text-xs leading-relaxed">
        {visible.length === 0 ? (
          <p className="text-muted-foreground">No log lines at this level.</p>
        ) : (
          visible.map((l) => (
            <div key={l.id} className="flex gap-3 whitespace-pre-wrap">
              <span className="shrink-0 text-muted-foreground/60 tabular-nums">{formatTime(l.timestamp)}</span>
              <span className={cn("w-11 shrink-0 uppercase", LEVEL_CLASS[l.level])}>{l.level}</span>
              <span className="w-14 shrink-0 text-muted-foreground/70">{l.source}</span>
              <span className={cn("min-w-0 break-all", l.level === "error" ? "text-destructive" : "text-foreground/90")}>{l.message}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------- Output */

export function OutputPanel({ execution }: { execution: Execution }) {
  const output = execution.output;
  const [view, setView] = useState<"preview" | "raw">("preview");

  if (!output) {
    return (
      <div className="flex flex-col items-center py-10 text-center">
        <FileX className="mb-2 size-5 text-muted-foreground" />
        <p className="text-sm font-medium">No output</p>
        <p className="text-sm text-muted-foreground">
          {execution.status === "failed" ? "The run failed before producing a result." : execution.status === "cancelled" ? "The run was cancelled before producing a result." : "This run did not return any output."}
        </p>
      </div>
    );
  }

  const pretty = output.format === "json" ? safePretty(output.content) : output.content;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(output.content);
      toast.success("Output copied to clipboard");
    } catch {
      toast.error("Clipboard access was blocked by the browser");
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="rounded-md border px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground uppercase">{output.format}</span>
          {output.format === "csv" && (
            <ToggleGroup type="single" size="sm" variant="outline" spacing={0} value={view} onValueChange={(v) => v && setView(v as "preview" | "raw")} aria-label="Output view">
              <ToggleGroupItem value="preview">Table</ToggleGroupItem>
              <ToggleGroupItem value="raw">Raw</ToggleGroupItem>
            </ToggleGroup>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={copy}>
            <Copy /> Copy
          </Button>
          <Button variant="outline" size="sm" onClick={() => downloadOutput(output.content, output.format, execution.taskName)}>
            <Download /> Download
          </Button>
        </div>
      </div>
      {output.format === "csv" && view === "preview" ? (
        <CsvTable content={output.content} />
      ) : (
        <pre className="scrollbar-thin max-h-[28rem] overflow-auto rounded-lg border bg-background/60 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground/90">
          {pretty}
        </pre>
      )}
    </div>
  );
}

function safePretty(content: string) {
  try {
    return JSON.stringify(JSON.parse(content), null, 2);
  } catch {
    return content;
  }
}

function CsvTable({ content }: { content: string }) {
  const [header, ...rows] = parseCsv(content);
  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {header.map((h, i) => (
              <TableHead key={i} className="font-mono text-xs">
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={i}>
              {r.map((cell, j) => (
                <TableCell key={j} className="text-xs">
                  {cell}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

import type { OutputFormat } from "@/types";

const MIME: Record<OutputFormat, string> = {
  json: "application/json",
  csv: "text/csv",
  text: "text/plain",
};

const EXT: Record<OutputFormat, string> = { json: "json", csv: "csv", text: "txt" };

/** Trigger a client-side file download for in-memory content. */
export function downloadText(content: string, filename: string, mime = "text/plain") {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadOutput(content: string, format: OutputFormat | "structured", baseName: string) {
  const safe = baseName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "output";
  const fmt: OutputFormat = format === "structured" ? "json" : format;
  downloadText(content, `${safe}.${EXT[fmt]}`, MIME[fmt]);
}

/** Minimal CSV parser (quotes aren't handled; good enough for previews). */
export function parseCsv(content: string): string[][] {
  return content
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(","));
}

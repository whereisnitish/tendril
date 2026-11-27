import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Standard page container: consistent max width and gutters on every page. */
export function PageContainer({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8", className)}>{children}</div>;
}

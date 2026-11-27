import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

interface SettingsSectionProps {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  action?: ReactNode;
  className?: string;
  danger?: boolean;
}

/** Card section used by every settings page: title, body and a footer bar. */
export function SettingsSection({ title, description, children, footer, action, className, danger }: SettingsSectionProps) {
  return (
    <Card className={cn("gap-0 py-0", danger && "ring-destructive/30", className)}>
      <CardHeader className="border-b px-5 py-4">
        <CardTitle className={cn(danger && "text-destructive")}>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {action && <div className="col-start-2 row-span-2 row-start-1 self-center justify-self-end">{action}</div>}
      </CardHeader>
      <CardContent className="px-5 py-5">{children}</CardContent>
      {footer && <CardFooter className="justify-end gap-2 px-5 py-3">{footer}</CardFooter>}
    </Card>
  );
}

/** A labelled field row: label + hint on the left, control on the right (stacked on mobile). */
export function FieldRow({ label, hint, htmlFor, children, error }: { label: string; hint?: ReactNode; htmlFor?: string; children: ReactNode; error?: string }) {
  return (
    <div className="grid gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] sm:gap-6">
      <div className="space-y-0.5">
        <label htmlFor={htmlFor} className="text-sm font-medium">
          {label}
        </label>
        {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
      </div>
      <div className="space-y-1.5">
        {children}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

export function SectionSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <Card className="gap-0 py-0">
      <div className="space-y-2 border-b px-5 py-4">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-3 w-64" />
      </div>
      <div className="space-y-5 px-5 py-5">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="grid gap-2 sm:grid-cols-2 sm:gap-6">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-8 w-full" />
          </div>
        ))}
      </div>
    </Card>
  );
}

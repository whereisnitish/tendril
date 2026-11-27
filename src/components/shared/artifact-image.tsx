"use client";

import { ImageOff, LoaderCircle } from "lucide-react";
import { useSignedArtifactUrl } from "@/hooks/backend/use-chat";
import { backendUrl } from "@/lib/backend/client";
import { cn } from "@/lib/utils";

/** A stored screenshot, loaded through a short-lived signed URL from the API. */
export function ArtifactImage({ artifactId, alt, className }: { artifactId: string; alt: string; className?: string }) {
  const { data, isPending, isError } = useSignedArtifactUrl(artifactId);
  if (isPending) {
    return (
      <div className={cn("flex items-center justify-center bg-muted/40", className)}>
        <LoaderCircle className="size-4 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (isError || !data) {
    return (
      <div className={cn("flex items-center justify-center bg-muted/40", className)} role="img" aria-label="Screenshot unavailable">
        <ImageOff className="size-4 text-muted-foreground" />
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element -- signed URL from the API origin, not a static asset
  return <img src={backendUrl(data.url)} alt={alt} className={cn("bg-black object-contain", className)} loading="lazy" />;
}

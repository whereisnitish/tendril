"use client";

import { Activity, Ellipsis, LoaderCircle, Pencil, Trash } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAgents } from "@/hooks/api/use-agents";
import { useDeleteCredential, useTestCredential } from "@/hooks/api/use-credentials";
import type { Credential } from "@/types";

/** Test / edit / delete menu for a single credential. Editing is delegated to the parent's dialog. */
export function CredentialActions({ credential, onEdit }: { credential: Credential; onEdit: (c: Credential) => void }) {
  const test = useTestCredential();
  const remove = useDeleteCredential();
  const { data: agents = [] } = useAgents();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const usedBy = agents.filter((a) => a.llm.credentialId === credential.id);

  async function runTest() {
    try {
      const result = await test.mutateAsync(credential.id);
      if (result.status === "connected") {
        toast.success("Connection OK", { description: `${result.name} authenticated successfully.` });
      } else {
        toast.error("Connection failed", { description: `${result.name} was rejected by the provider (401). Rotate the key.` });
      }
    } catch {
      // handled by hook
    }
  }

  async function confirmDelete() {
    try {
      await remove.mutateAsync(credential.id);
      toast.success("Credential deleted", { description: credential.name });
      setConfirmOpen(false);
    } catch {
      // handled by hook
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${credential.name}`}>
            {test.isPending ? <LoaderCircle className="animate-spin" /> : <Ellipsis />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onSelect={runTest} disabled={test.isPending}>
            <Activity /> Test connection
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onEdit(credential)}>
            <Pencil /> Edit / rotate
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirmOpen(true)}>
            <Trash /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Delete “${credential.name}”?`}
        description={
          usedBy.length > 0
            ? `${usedBy.length} agent${usedBy.length === 1 ? "" : "s"} (${usedBy.map((a) => a.name).join(", ")}) use${usedBy.length === 1 ? "s" : ""} this key and will lose access to the model until you assign another credential.`
            : "No agents currently use this key. This can't be undone."
        }
        confirmLabel="Delete credential"
        destructive
        loading={remove.isPending}
        onConfirm={confirmDelete}
      />
    </>
  );
}

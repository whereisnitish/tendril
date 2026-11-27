"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { EllipsisVertical, LoaderCircle, Lock, Send, Trash, UserPlus, Users } from "lucide-react";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { UserAvatar } from "@/components/layout/user-menu";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useInviteMember, useMe, useRemoveMember, useTeam, useUpdateMemberRole } from "@/hooks/api/use-account";
import { formatDate, timeAgo } from "@/lib/format";
import type { Role, TeamMember } from "@/types";
import { SettingsSection } from "./settings-section";

const ASSIGNABLE_ROLES: { value: Exclude<Role, "owner">; label: string; hint: string }[] = [
  { value: "admin", label: "Admin", hint: "Manage agents, API keys, members and settings" },
  { value: "member", label: "Member", hint: "Create and run agents and tasks" },
];

export function TeamSettings() {
  const { data: team, isPending, isError, refetch } = useTeam();
  const { data: me } = useMe();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [removing, setRemoving] = useState<TeamMember | null>(null);
  const updateRole = useUpdateMemberRole();
  const remove = useRemoveMember();

  const seats = team?.length ?? 0;

  return (
    <>
      <SettingsSection
        title="Seats"
        description="Invited members count toward your seat limit."
        action={
          <Button onClick={() => setInviteOpen(true)}>
            <UserPlus /> Invite member
          </Button>
        }
      >
        {isPending ? (
          <Skeleton className="h-10 w-full" />
        ) : (
          <p className="text-sm">
            <span className="font-semibold tabular-nums">{seats}</span>
            <span className="text-muted-foreground"> {seats === 1 ? "person has" : "people have"} access, including pending invitations.</span>
          </p>
        )}
      </SettingsSection>

      <SettingsSection title="Members" description="People with access to this workspace and their roles.">
        {isPending ? (
          <div className="space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : isError ? (
          <ErrorState onRetry={() => void refetch()} />
        ) : !team?.length ? (
          <EmptyState icon={Users} title="No members yet" description="Invite teammates to collaborate on agents and runs." />
        ) : (
          <div className="-mx-5 -my-5 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-5">Member</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden md:table-cell">Joined</TableHead>
                  <TableHead className="hidden md:table-cell">Last active</TableHead>
                  <TableHead className="w-12 pr-5">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {team.map((m) => {
                  const isSelf = m.id === me?.id;
                  const isOwner = m.role === "owner";
                  return (
                    <TableRow key={m.id}>
                      <TableCell className="pl-5">
                        <div className="flex items-center gap-3">
                          <UserAvatar name={m.name} className="size-8" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-sm font-medium">
                              <span className="truncate">{m.name}</span>
                              {isSelf && <span className="text-xs font-normal text-muted-foreground">(you)</span>}
                            </div>
                            <div className="truncate text-xs text-muted-foreground">{m.email}</div>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        {isOwner ? (
                          <span className="inline-flex h-7 items-center gap-1.5 px-1 text-sm text-muted-foreground">
                            <Lock className="size-3.5" /> Owner
                          </span>
                        ) : (
                          <Select
                            value={m.role}
                            disabled={updateRole.isPending}
                            onValueChange={(role) =>
                              updateRole.mutate(
                                { id: m.id, role: role as Role },
                                { onSuccess: () => toast.success(`${m.name} is now ${role === "admin" ? "an admin" : `a ${role}`}`) },
                              )
                            }
                          >
                            <SelectTrigger size="sm" className="w-28" aria-label={`Role for ${m.name}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {ASSIGNABLE_ROLES.map((r) => (
                                <SelectItem key={r.value} value={r.value}>
                                  {r.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusBadge meta={m.status === "active" ? { label: "Active", tone: "success" } : { label: "Invited", tone: "warning" }} />
                      </TableCell>
                      <TableCell className="hidden text-sm text-muted-foreground md:table-cell">{formatDate(m.joinedAt)}</TableCell>
                      <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                        {m.status === "invited" ? "—" : timeAgo(m.lastActiveAt)}
                      </TableCell>
                      <TableCell className="pr-5 text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${m.name}`}>
                              <EllipsisVertical />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48">
                            {m.status === "invited" && (
                              <DropdownMenuItem onSelect={() => toast.success("Invitation resent", { description: `A new invite link was sent to ${m.email}.` })}>
                                <Send /> Resend invite
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem
                              onSelect={() => {
                                void navigator.clipboard?.writeText(m.email);
                                toast.success("Email copied");
                              }}
                            >
                              Copy email
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" disabled={isOwner || isSelf} onSelect={() => setRemoving(m)}>
                              <Trash /> {m.status === "invited" ? "Revoke invite" : "Remove member"}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </SettingsSection>

      <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} existing={team?.map((m) => m.email.toLowerCase()) ?? []} />

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={removing?.status === "invited" ? "Revoke invitation?" : `Remove ${removing?.name}?`}
        description={
          removing?.status === "invited"
            ? `${removing?.email} will no longer be able to join this workspace.`
            : `${removing?.name} will immediately lose access to agents, sessions and run history in this workspace.`
        }
        confirmLabel={removing?.status === "invited" ? "Revoke invite" : "Remove member"}
        destructive
        loading={remove.isPending}
        onConfirm={() => {
          if (!removing) return;
          const target = removing;
          remove.mutate(target, {
            onSuccess: () => {
              setRemoving(null);
              toast.success(target.status === "invited" ? "Invitation revoked" : `${target.name} was removed`);
            },
          });
        }}
      />
    </>
  );
}

function InviteDialog({
  open,
  onOpenChange,
  existing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existing: string[];
}) {
  const invite = useInviteMember();
  const schema = z.object({
    email: z
      .email("Enter a valid email address")
      .refine((e) => !existing.includes(e.toLowerCase()), "This person is already a member or invited"),
    role: z.enum(["admin", "member"]),
  });
  type Values = z.infer<typeof schema>;
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: "", role: "member" } });

  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) reset();
  };

  const onSubmit = handleSubmit((values) => {
    invite.mutate(values, {
      onSuccess: (result) => {
        toast.success(result.status === "added" ? "Member added" : "Invitation created", {
          description: result.status === "added" ? `${values.email} now has access as ${values.role}.` : `${values.email} joins as ${values.role} when they sign up.`,
        });
        close(false);
      },
    });
  });

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <DialogHeader>
            <DialogTitle>Invite a teammate</DialogTitle>
            <DialogDescription>
              Someone who already has an account is added right away. Anyone else is invited and joins when they sign up with this email.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="invite-email">Email address</Label>
            <Input id="invite-email" type="email" placeholder="name@company.com" autoComplete="off" aria-invalid={!!errors.email} {...register("email")} />
            {errors.email && <p className="text-xs text-destructive">{errors.email.message}</p>}
          </div>
          <div className="space-y-2">
            <Label htmlFor="invite-role">Role</Label>
            <Controller
              control={control}
              name="role"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange}>
                  <SelectTrigger id="invite-role" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ASSIGNABLE_ROLES.map((r) => (
                      <SelectItem key={r.value} value={r.value}>
                        <span className="flex flex-col">
                          <span>{r.label}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            <p className="text-xs text-muted-foreground">
              {ASSIGNABLE_ROLES.map((r) => `${r.label}: ${r.hint}`).join(" · ")}
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={invite.isPending}>
              {invite.isPending && <LoaderCircle className="animate-spin" />}
              Send invite
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

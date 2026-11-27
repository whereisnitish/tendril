"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LoaderCircle } from "lucide-react";
import { useEffect } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { UserAvatar } from "@/components/layout/user-menu";
import { ErrorState } from "@/components/shared/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMe, useUpdateProfile } from "@/hooks/api/use-account";
import type { User } from "@/types";
import { FieldRow, SectionSkeleton, SettingsSection } from "./settings-section";

const schema = z.object({
  name: z.string().trim().min(1, "Enter your name").max(120, "Keep it under 120 characters"),
});
type FormValues = z.infer<typeof schema>;

const ROLE_LABEL: Record<User["role"], string> = { owner: "Owner", admin: "Admin", member: "Member" };

export function ProfileSettings() {
  const { data: me, isPending, isError, refetch } = useMe();
  if (isPending) return <SectionSkeleton rows={3} />;
  if (isError || !me) return <ErrorState onRetry={() => void refetch()} />;
  return <ProfileForm me={me} />;
}

function ProfileForm({ me }: { me: User }) {
  const update = useUpdateProfile();
  const saving = update.isPending;
  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors, isDirty },
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { name: me.name } });

  useEffect(() => reset({ name: me.name }), [me, reset]);

  const name = useWatch({ control, name: "name" });

  const onSubmit = handleSubmit((values) =>
    update.mutate(values, {
      onSuccess: (saved) => {
        reset({ name: saved.name });
        toast.success("Profile updated");
      },
    }),
  );

  return (
    <form onSubmit={onSubmit} noValidate>
      <SettingsSection
        title="Profile"
        description="Your personal details across all workspaces."
        footer={
          <>
            <Button type="button" variant="ghost" disabled={!isDirty || saving} onClick={() => reset({ name: me.name })}>
              Discard
            </Button>
            <Button type="submit" disabled={!isDirty || saving}>
              {saving && <LoaderCircle className="animate-spin" />}
              Save profile
            </Button>
          </>
        }
      >
        <div className="divide-y">
          <FieldRow label="Avatar" hint="Generated from your initials.">
            <UserAvatar name={name || me.name} className="size-12 text-base" />
          </FieldRow>
          <FieldRow label="Full name" htmlFor="name" error={errors.name?.message}>
            <Input id="name" aria-invalid={!!errors.name} autoComplete="name" {...register("name")} />
          </FieldRow>
          <FieldRow label="Email" hint="Used for sign-in. It can't be changed here." htmlFor="email">
            <Input id="email" type="email" value={me.email} readOnly disabled />
          </FieldRow>
          <FieldRow label="Role" hint="Your role in this workspace. Ask an owner to change it.">
            <div className="flex h-8 items-center">
              <Badge variant="secondary">{ROLE_LABEL[me.role]}</Badge>
            </div>
          </FieldRow>
        </div>
      </SettingsSection>
    </form>
  );
}

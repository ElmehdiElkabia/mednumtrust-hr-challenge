import type { DemoUser } from "@/components/auth/auth-client";
import { AUTH_COPY } from "@/components/auth/copy";
import { initialsOf } from "@/components/auth/validation";
import type { Lang } from "@/components/assistant/types";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { WORKSPACE_COPY } from "./copy";

export function ProfileAvatar({ user }: { user: DemoUser }) {
  return (
    <Avatar aria-hidden>
      <AvatarFallback className="bg-[#bdeee6] text-[#105753]">
        {initialsOf(user.first_name, user.last_name)}
      </AvatarFallback>
    </Avatar>
  );
}

export function ProfileDetails({ user, lang }: { user: DemoUser; lang: Lang }) {
  const t = WORKSPACE_COPY[lang];
  const fields = [
    [t.role, AUTH_COPY[lang].roles[user.role]],
    [t.job, user.job_title],
    [t.department, user.department],
    [t.site, user.site],
  ];
  return (
    <dl className="divide-y divide-border">
      {fields.map(
        ([label, value]) =>
          value && (
            <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-ui">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-medium wrap-anywhere">{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

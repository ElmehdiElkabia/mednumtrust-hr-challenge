import { CircleAlert, Inbox, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

type StateProps = {
  title: string;
  description?: string;
  icon?: LucideIcon;
  action?: ReactNode;
  className?: string;
};

function State({
  title,
  description,
  icon: Icon,
  action,
  className,
  error,
}: StateProps & { icon: LucideIcon; error?: boolean }) {
  return (
    <div className={cn("flex flex-col items-center gap-2 py-5 text-center", className)}>
      <Icon aria-hidden className={cn("size-6", error ? "text-alert" : "text-muted-foreground")} />
      <div role={error ? "alert" : "status"}>
        <p className="font-semibold">{title}</p>
        {description && <p className="mt-1 max-w-sm text-ui text-muted-foreground">{description}</p>}
      </div>
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

export function EmptyState({ icon = Inbox, ...props }: StateProps) {
  return <State icon={icon} {...props} />;
}

export function ErrorState({ icon = CircleAlert, ...props }: StateProps) {
  return <State icon={icon} error {...props} />;
}

import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit items-center gap-1.5 rounded-sm px-2.5 py-1 text-meta font-medium [&_svg]:size-3.5",
  {
    variants: {
      variant: {
        neutral: "bg-muted text-n-7",
        success: "bg-accent text-accent-foreground",
        info: "bg-info-wash text-info",
        warning: "bg-caution-wash text-caution",
        destructive: "bg-alert-wash text-alert",
        violet: "bg-violet-wash text-violet",
      },
    },
    defaultVariants: { variant: "neutral" },
  },
);

export function Badge({ className, variant, ...props }: ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}

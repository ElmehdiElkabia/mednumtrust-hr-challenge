import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 font-medium whitespace-nowrap transition-colors duration-150 [&_svg:not([class*=size-])]:size-4 disabled:pointer-events-none disabled:opacity-45 disabled:aria-busy:opacity-100 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-primary text-primary-foreground hover:bg-primary-hover active:bg-primary-hover/90",
        secondary: "bg-accent text-accent-foreground hover:bg-primary/15",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline: "border border-border bg-card text-foreground hover:border-n-4 hover:bg-n-1",
        ghost: "text-n-7 hover:bg-n-2 hover:text-n-9",
        quiet: "text-n-6 hover:text-n-9",
      },
      size: {
        sm: "h-8 rounded-md px-3 text-ui",
        md: "h-9 rounded-md px-3.5 text-ui",
        lg: "h-11 rounded-lg px-4 text-sm",
        icon: "size-8 rounded-md",
        inline: "h-7 rounded-sm px-1.5 text-meta",
      },
    },
    defaultVariants: { variant: "outline", size: "md" },
  },
);

type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean };

export function Button({ className, variant, size, asChild = false, type, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      data-slot="button"
      type={asChild ? undefined : (type ?? "button")}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { buttonVariants };

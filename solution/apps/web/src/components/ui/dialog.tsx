"use client";

import { X } from "lucide-react";
import { Dialog as Primitive } from "radix-ui";
import type { ComponentProps } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const Dialog = Primitive.Root;
export const DialogTrigger = Primitive.Trigger;
export const DialogClose = Primitive.Close;

export function DialogContent({
  closeLabel,
  children,
  className,
  ...props
}: ComponentProps<typeof Primitive.Content> & { closeLabel: string }) {
  return (
    <Primitive.Portal>
      <Primitive.Overlay className="fixed inset-0 z-40 bg-black/45 animate-in fade-in-0" />
      <Primitive.Content
        className={cn(
          "fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[min(28rem,92vw)] -translate-1/2 flex-col gap-4 overflow-auto rounded-2xl border border-border bg-popover p-6 text-popover-foreground shadow-floating animate-in fade-in-0 zoom-in-95",
          className,
        )}
        {...props}
      >
        {children}
        <Primitive.Close asChild>
          <Button size="icon" variant="ghost" className="absolute top-4 right-4" aria-label={closeLabel}>
            <X />
          </Button>
        </Primitive.Close>
      </Primitive.Content>
    </Primitive.Portal>
  );
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof Primitive.Title>) {
  return <Primitive.Title className={cn("pr-8 text-lg font-semibold tracking-tight", className)} {...props} />;
}

export function DialogDescription({ className, ...props }: ComponentProps<typeof Primitive.Description>) {
  return (
    <Primitive.Description className={cn("text-sm leading-relaxed text-muted-foreground", className)} {...props} />
  );
}

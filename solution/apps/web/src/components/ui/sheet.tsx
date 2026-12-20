"use client";

import { X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useRef, type ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const Sheet = Dialog.Root;
export const SheetTrigger = Dialog.Trigger;
export const SheetClose = Dialog.Close;
export const SheetTitle = Dialog.Title;
export const SheetDescription = Dialog.Description;

type SheetContentProps = ComponentProps<typeof Dialog.Content> & {
  side?: "left" | "right";
  closeLabel: string;
};

/** A side panel for narrow screens: the rail slides from the left, evidence from the right. */
export function SheetContent({ side = "right", closeLabel, className, children, onOpenAutoFocus, ...props }: SheetContentProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-40 bg-black/45 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
      <Dialog.Content
        className={cn(
          "fixed inset-y-0 z-50 flex flex-col outline-none data-[state=closed]:animate-out data-[state=closed]:duration-200 data-[state=open]:animate-in data-[state=open]:duration-300",
          side === "right"
            ? "right-0 w-[min(100vw,440px)] border-l border-border data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right"
            : "left-0 w-[min(88vw,280px)] data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left",
          className,
        )}
        {...props}
        ref={contentRef}
        onOpenAutoFocus={(event) => {
          onOpenAutoFocus?.(event);
          if (event.defaultPrevented) return;
          // Land on the panel itself, not the close button: its title is announced and no ring flashes in a corner.
          event.preventDefault();
          contentRef.current?.focus();
        }}
      >
        {children}
        <Dialog.Close
          aria-label={closeLabel}
          className={cn(
            "absolute top-3 right-3 grid size-8 place-items-center rounded-md transition-colors",
            side === "left" ? "text-wall-ink-2 hover:bg-wall-raised hover:text-wall-ink" : "text-n-6 hover:bg-n-2 hover:text-n-9",
          )}
        >
          <X className="size-4" strokeWidth={1.75} />
        </Dialog.Close>
      </Dialog.Content>
    </Dialog.Portal>
  );
}

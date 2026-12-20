"use client";

import { CircleAlert, Eye, EyeOff } from "lucide-react";
import { useState, type ComponentProps, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type FieldProps = Omit<ComponentProps<"input">, "id" | "aria-invalid" | "aria-describedby"> & {
  id: string;
  label: string;
  hint?: string;
  error?: string | null;
  trailing?: ReactNode;
};

/** A labelled input with its hint and inline error wired for assistive technology. */
export function Field({ id, label, hint, error, trailing, className, ...input }: FieldProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-ui font-medium text-foreground">
        {label}
      </label>
      <div className="relative">
        <Input
          required
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={[hintId, errorId].filter(Boolean).join(" ") || undefined}
          className={cn(trailing && "pr-12", className)}
          {...input}
        />
        {trailing ? <div className="absolute inset-y-0 right-1 flex items-center">{trailing}</div> : null}
      </div>
      {hint ? (
        <p id={hintId} className="text-meta text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="flex items-start gap-1.5 text-meta font-medium text-alert wrap-anywhere">
          <CircleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Password field with a visibility toggle that keeps focus in place. */
export function PasswordField({ showLabel, hideLabel, ...props }: Omit<FieldProps, "type" | "trailing"> & { showLabel: string; hideLabel: string }) {
  const [visible, setVisible] = useState(false);
  return (
    <Field
      {...props}
      type={visible ? "text" : "password"}
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      trailing={
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? hideLabel : showLabel}
          aria-pressed={visible}
          aria-controls={props.id}
          className="grid size-10 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          {visible ? <EyeOff aria-hidden className="size-4" /> : <Eye aria-hidden className="size-4" />}
        </button>
      }
    />
  );
}

/**
 * Inline message for a whole form: what happened and what to do next. Render it
 * inside a live region that is always in the page, so the change is announced.
 */
export function FormNotice({ tone, children }: { tone: "caution" | "success" | "error"; children: ReactNode }) {
  return (
    <div
      className={cn(
        "rounded-lg border px-3.5 py-3 text-ui leading-snug",
        tone === "caution" && "border-caution/25 bg-caution-wash text-caution",
        tone === "success" && "border-primary/25 bg-accent text-accent-foreground",
        tone === "error" && "border-alert/25 bg-alert-wash text-alert",
      )}
    >
      {children}
    </div>
  );
}

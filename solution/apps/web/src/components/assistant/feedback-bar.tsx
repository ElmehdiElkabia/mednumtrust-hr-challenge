"use client";

import { Check, PencilLine, ThumbsDown, ThumbsUp } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Copy } from "./copy";

/** Rating and correction for one answer. Not sent anywhere until the screen is wired to the service. */
export function FeedbackBar({ t }: { t: Copy }) {
  const [rating, setRating] = useState<1 | -1 | null>(null);
  const [mode, setMode] = useState<"idle" | "writing" | "sent">("idle");
  const [text, setText] = useState("");
  const fieldId = useId();

  const rate = (value: 1 | -1) => setRating((r) => (r === value ? null : value));

  return (
    <div className="mt-2 ml-4 sm:ml-6">
      <div className="flex flex-wrap items-center gap-1">
        <Button variant="quiet" size="inline" aria-pressed={rating === 1} onClick={() => rate(1)} className={cn(rating === 1 && "text-n-9")}>
          <ThumbsUp className="size-3.5" strokeWidth={1.75} aria-hidden fill={rating === 1 ? "currentColor" : "none"} />
          {t.useful}
        </Button>
        <Button variant="quiet" size="inline" aria-pressed={rating === -1} onClick={() => rate(-1)} className={cn(rating === -1 && "text-n-9")}>
          <ThumbsDown className="size-3.5" strokeWidth={1.75} aria-hidden fill={rating === -1 ? "currentColor" : "none"} />
          {t.notUseful}
        </Button>
        {mode === "idle" ? (
          <Button variant="quiet" size="inline" onClick={() => setMode("writing")}>
            <PencilLine className="size-3.5" strokeWidth={1.75} aria-hidden />
            {t.suggestCorrection}
          </Button>
        ) : null}
      </div>

      {mode === "writing" ? (
        <form
          className="mt-2 max-w-[440px]"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) setMode("sent");
          }}
        >
          <label htmlFor={fieldId} className="mb-1 block text-meta font-medium text-n-7">
            {t.correctionLabel}
          </label>
          <textarea
            id={fieldId}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            autoFocus
            placeholder={t.correctionPlaceholder}
            className="w-full resize-y rounded-md border border-input bg-card px-3 py-2 text-ui text-n-9 placeholder:text-n-6 focus-visible:border-wall focus-visible:outline-none"
          />
          <div className="mt-2 flex gap-2">
            <Button type="submit" variant="primary" size="sm" disabled={!text.trim()}>
              {t.sendCorrection}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setMode("idle")}>
              {t.cancel}
            </Button>
          </div>
        </form>
      ) : null}

      {mode === "sent" ? (
        <p role="status" className="mt-2 flex max-w-[440px] items-start gap-2 text-meta text-n-7">
          <Check className="mt-0.5 size-3.5 shrink-0" strokeWidth={2} aria-hidden />
          {t.correctionThanks}
        </p>
      ) : null}
    </div>
  );
}

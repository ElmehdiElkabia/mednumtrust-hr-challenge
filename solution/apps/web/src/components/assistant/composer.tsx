"use client";

import { ArrowUp } from "lucide-react";
import { useCallback, useId, useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import type { Copy } from "./copy";

interface ComposerProps {
  t: Copy;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  /** Receives the textarea so the screen can focus it (new question, follow-ups). */
  onElement: (el: HTMLTextAreaElement | null) => void;
  /** An answer is on its way: the next question waits for it. */
  busy?: boolean;
}

const MAX_HEIGHT = 168;

export function Composer({ t, value, onChange, onSubmit, onElement, busy = false }: ComposerProps) {
  const hintId = useId();
  const fieldId = "question";

  const localRef = useRef<HTMLTextAreaElement | null>(null);
  const setRef = useCallback(
    (el: HTMLTextAreaElement | null) => {
      localRef.current = el;
      onElement(el);
    },
    [onElement],
  );

  // Grow with the text up to six lines, then scroll.
  useLayoutEffect(() => {
    const el = localRef.current;
    if (!el) return;
    const resize = () => {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`;
    };
    resize();
    // The available line width also changes when the sidebar collapses.
    const observer = new ResizeObserver(resize);
    if (el.parentElement) observer.observe(el.parentElement);
    return () => observer.disconnect();
  }, [value]);

  const canSend = value.trim().length > 0;
  // The send button keeps its primary colour when empty: pressing it then returns focus to the field.

  return (
    <div className="border-t border-n-2">
      <form
        className="mx-auto w-full max-w-[720px] px-4 pt-3 pb-4 sm:px-10 sm:pb-5"
        onSubmit={(e) => {
          e.preventDefault();
          // An empty send points the person back to the field instead of doing nothing.
          if (canSend) onSubmit();
          else localRef.current?.focus();
        }}
      >
        <div className="flex items-end gap-3 rounded-[10px] border border-n-3 bg-card py-2 pr-2 pl-4 transition-colors focus-within:border-ring">
          <label htmlFor={fieldId} className="sr-only">
            {t.composerLabel}
          </label>
          <textarea
            id={fieldId}
            ref={setRef}
            value={value}
            rows={1}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (canSend) onSubmit();
              }
            }}
            placeholder={t.composerPlaceholder}
            aria-describedby={hintId}
            className="max-h-[168px] min-h-[24px] flex-1 resize-none bg-transparent py-1.5 text-[14.5px] leading-6 text-n-9 placeholder:text-n-6 focus-visible:outline-none"
          />
          <Button type="submit" variant="primary" size="sm" className="h-8" disabled={busy} aria-busy={busy}>
            <ArrowUp className="size-4" strokeWidth={2} aria-hidden />
            {t.send}
          </Button>
        </div>
        <p id={hintId} className="mt-1.5 px-1 text-meta text-n-6">
          {t.composerHint}
        </p>
      </form>
    </div>
  );
}

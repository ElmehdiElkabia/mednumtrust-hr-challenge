"use client";

import { Check, CloudOff, PencilLine, ThumbsDown, ThumbsUp } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { sendFeedback } from "./api";
import type { Copy } from "./copy";

/**
 * Rating and correction for one answer, sent to POST /api/assistant/feedback with the answer's
 * message_id. The server checks the answer belongs to the signed-in user in this conversation.
 */
export function FeedbackBar({ t, sessionId, messageId }: { t: Copy; sessionId: string; messageId: string }) {
  const [rating, setRating] = useState<1 | -1 | null>(null);
  const [mode, setMode] = useState<"idle" | "writing" | "sending" | "sent">("idle");
  const [learned, setLearned] = useState(false);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState("");
  const fieldId = useId();

  // A rating is sent once per click; choosing the other one sends it too (the latest counts).
  const rate = async (value: 1 | -1) => {
    if (rating === value) return;
    const previous = rating;
    setRating(value);
    setFailed(false);
    const result = await sendFeedback(sessionId, messageId, value, null);
    if (!result.ok) {
      setRating(previous);
      setFailed(true);
    }
  };

  const sendCorrection = async () => {
    const correction = text.trim();
    if (!correction) return;
    setMode("sending");
    setFailed(false);
    const result = await sendFeedback(sessionId, messageId, rating, correction);
    if (!result.ok) {
      setMode("writing");
      setFailed(true);
      return;
    }
    setLearned(result.data.learning_status === "learned");
    setMode("sent");
  };

  return (
    <div className="mt-2 ml-4 sm:ml-6">
      <div className="flex flex-wrap items-center gap-1">
        <Button variant="quiet" size="inline" aria-pressed={rating === 1} onClick={() => void rate(1)} className={cn(rating === 1 && "text-n-9")}>
          <ThumbsUp className="size-3.5" strokeWidth={1.75} aria-hidden fill={rating === 1 ? "currentColor" : "none"} />
          {t.useful}
        </Button>
        <Button variant="quiet" size="inline" aria-pressed={rating === -1} onClick={() => void rate(-1)} className={cn(rating === -1 && "text-n-9")}>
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

      {mode === "writing" || mode === "sending" ? (
        <form
          className="mt-2 max-w-[440px]"
          onSubmit={(e) => {
            e.preventDefault();
            void sendCorrection();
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
            className="w-full resize-y rounded-md border border-input bg-card px-3 py-2 text-ui text-n-9 placeholder:text-n-6 focus-visible:border-ring focus-visible:outline-none"
          />
          <div className="mt-2 flex gap-2">
            <Button type="submit" variant="primary" size="sm" disabled={!text.trim() || mode === "sending"} aria-busy={mode === "sending"}>
              {t.sendCorrection}
            </Button>
            <Button variant="ghost" size="sm" disabled={mode === "sending"} onClick={() => setMode("idle")}>
              {t.cancel}
            </Button>
          </div>
        </form>
      ) : null}

      {mode === "sent" ? (
        <p role="status" className="mt-2 flex max-w-[440px] items-start gap-2 text-meta text-n-7">
          <Check className="mt-0.5 size-3.5 shrink-0" strokeWidth={2} aria-hidden />
          {learned ? t.correctionLearned : t.correctionThanks}
        </p>
      ) : null}

      {failed ? (
        <p role="alert" className="mt-2 flex max-w-[440px] items-start gap-2 text-meta text-n-7">
          <CloudOff className="mt-0.5 size-3.5 shrink-0 text-caution" strokeWidth={2} aria-hidden />
          {t.feedbackFailed}
        </p>
      ) : null}
    </div>
  );
}

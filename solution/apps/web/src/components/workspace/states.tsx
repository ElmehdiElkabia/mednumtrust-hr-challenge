"use client";

import { RotateCw } from "lucide-react";
import { AUTH_COPY } from "@/components/auth/copy";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/state";
import { WORKSPACE_COPY } from "./copy";
import { useLanguage } from "./use-language";

export function Unavailable() {
  const lang = useLanguage();
  const t = WORKSPACE_COPY[lang];
  return (
    <div className="grid min-h-[70dvh] place-items-center px-4" lang={lang}>
      <ErrorState
        title={t.loadingError}
        description={t.tryAgain}
        action={
          <Button onClick={() => window.location.reload()}>
            <RotateCw />
            {AUTH_COPY[lang].retry}
          </Button>
        }
      />
    </div>
  );
}

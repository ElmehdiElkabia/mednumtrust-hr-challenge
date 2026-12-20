"use client";

import { ThemeProvider as Provider } from "next-themes";
import type { ReactNode } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";

export function ThemeProvider({ children }: { children: ReactNode }) {
  return (
    <Provider attribute="class" defaultTheme="light" storageKey="osiris-theme" enableSystem disableTransitionOnChange>
      <TooltipProvider delayDuration={400}>{children}</TooltipProvider>
    </Provider>
  );
}

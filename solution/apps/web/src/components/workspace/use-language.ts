"use client";

import { useSearchParams } from "next/navigation";
import type { Lang } from "@/components/assistant/types";

export function useLanguage(): Lang {
  return useSearchParams().get("lang") === "en" ? "en" : "fr";
}

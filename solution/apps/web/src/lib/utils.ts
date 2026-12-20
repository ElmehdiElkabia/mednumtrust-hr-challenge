import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// The theme defines named font sizes (globals.css --text-*). Without registering them,
// tailwind-merge reads `text-ui` as a colour and drops the real colour class beside it.
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ["label", "meta", "ui", "answer", "title"] } },
});

/** Joins class names and resolves conflicting Tailwind utilities (shadcn/ui convention). */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

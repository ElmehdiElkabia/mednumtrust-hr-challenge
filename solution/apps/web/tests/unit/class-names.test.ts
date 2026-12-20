import { describe, expect, it } from "vitest";
import { cn } from "@/lib/utils";

describe("cn", () => {
  it("keeps a text colour next to a named theme font size", () => {
    expect(cn("bg-primary text-primary-foreground", "h-8 text-ui")).toBe("bg-primary text-primary-foreground h-8 text-ui");
    expect(cn("text-n-6 text-meta", "text-label")).toBe("text-n-6 text-label");
  });

  it("still resolves two colours to the last one", () => {
    expect(cn("text-n-6", "text-n-9")).toBe("text-n-9");
  });
});

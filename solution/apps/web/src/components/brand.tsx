import Image from "next/image";
import { cn } from "@/lib/utils";

export function Brand({ large = false }: { large?: boolean }) {
  return (
    <span className={cn("inline-flex items-center text-white", large ? "gap-3" : "gap-2.5")}>
      <Image
        src="/osiris.svg"
        alt=""
        width={64}
        height={64}
        className={large ? "size-11 @min-[320px]:size-14" : "size-11"}
      />
      <span>
        <span
          className={cn(
            "block leading-none font-bold tracking-[0.075em]",
            large ? "text-2xl @min-[320px]:text-3xl" : "text-[23px]",
          )}
        >
          OSIRIS
        </span>
        <span className={cn("mt-1 block leading-tight", large ? "text-sm text-white/85" : "text-meta text-wall-ink-3")}>
          MedNumTrust
        </span>
      </span>
    </span>
  );
}

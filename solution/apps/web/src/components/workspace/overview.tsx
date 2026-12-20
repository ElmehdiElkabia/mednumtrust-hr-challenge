"use client";

import { ArrowUpRight, Sparkles } from "lucide-react";
import Link from "next/link";
import { COPY } from "@/components/assistant/copy";
import type { DemoUser } from "@/components/auth/auth-client";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { WORKSPACE_COPY } from "./copy";
import { ProfileDetails } from "./profile";
import { useLanguage } from "./use-language";

export function Overview({ user }: { user: DemoUser }) {
  const lang = useLanguage();
  const t = WORKSPACE_COPY[lang];
  return (
    <div className="mx-auto max-w-[1200px] px-5 py-7 sm:px-8 lg:py-8 xl:px-10">
      <h1 className="text-[28px] leading-tight font-semibold tracking-tight sm:text-[34px]">
        {t.hello}, {user.first_name}
      </h1>
      <p className="mt-2 text-[15px] text-muted-foreground">{COPY[lang].scope[user.role]}</p>
      <div className="mt-6 grid gap-5 md:grid-cols-[1.15fr_1fr]">
        <Card>
          <CardTitle className="flex items-center gap-2.5">
            <Sparkles className="size-5 text-primary" />
            {t.questions}
          </CardTitle>
          <ul className="divide-y divide-border">
            {COPY[lang].suggestions[user.role].map((question, i) => (
              <li key={question}>
                <Link
                  href={"/assistant?prompt=" + i + (lang === "en" ? "&lang=en" : "")}
                  prefetch={false}
                  className="flex min-h-14 items-center justify-between gap-4 rounded-sm py-3 font-medium transition-colors hover:text-primary"
                >
                  {question}
                  <ArrowUpRight aria-hidden className="size-4 shrink-0 text-primary" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>{t.profileLabel}</CardTitle>
            <Badge variant="success">{t.demo}</Badge>
          </div>
          <ProfileDetails user={user} lang={lang} />
        </Card>
      </div>
    </div>
  );
}

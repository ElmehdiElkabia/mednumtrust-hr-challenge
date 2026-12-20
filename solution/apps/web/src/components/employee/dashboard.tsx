"use client";

import { CalendarDays, ChevronRight, Eye, EyeOff, GraduationCap, LoaderCircle, Wallet } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { revealSalary } from "@/app/(workspace)/overview/actions";
import type { Lang } from "@/components/assistant/types";
import { Landscape } from "@/components/landscape";
import { EmptyState } from "@/components/ui/state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { DashboardHeader, DashboardAsk } from "@/components/workspace/dashboard";
import { useLanguage } from "@/components/workspace/use-language";
import { cn } from "@/lib/utils";
import type { EmployeeOverview } from "@/server/services/employee-overview";
import { EMPLOYEE_COPY, type Panel } from "./copy";

function formatDate(
  value: string,
  lang: Lang,
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" },
) {
  const formatted = new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", { ...options, timeZone: "UTC" }).format(
    new Date(value),
  );
  return lang === "fr" ? formatted.replace(/^1 /, "1ᵉʳ ") : formatted;
}

function euros(value: number, lang: Lang) {
  return new Intl.NumberFormat(lang === "fr" ? "fr-FR" : "en-GB", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  }).format(value);
}

function Ask({ topic }: { topic: Panel }) {
  const lang = useLanguage();
  const t = EMPLOYEE_COPY[lang];
  return <DashboardAsk topic={topic}>{t.prompts[topic]}</DashboardAsk>;
}

function Detail({
  panel,
  title,
  description,
  trigger,
  children,
}: {
  panel: Panel;
  title: string;
  description: string;
  trigger: ReactElement;
  children: ReactNode;
}) {
  const lang = useLanguage();
  const active = useSearchParams().get("panel") === panel;
  function toggle(open: boolean) {
    const url = new URL(window.location.href);
    if (open) url.searchParams.set("panel", panel);
    else url.searchParams.delete("panel");
    window.history.replaceState(null, "", url);
  }
  return (
    <Sheet open={active} onOpenChange={toggle}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent className="gap-6 overflow-y-auto bg-card p-6" closeLabel={EMPLOYEE_COPY[lang].close}>
        <div className="space-y-2 border-b border-border pb-5">
          <SheetTitle className="pr-9 text-xl font-semibold tracking-tight">{title}</SheetTitle>
          <SheetDescription className="leading-relaxed text-muted-foreground">{description}</SheetDescription>
        </div>
        {children}
        <Ask topic={panel} />
      </SheetContent>
    </Sheet>
  );
}

function Leave({ balance, date }: Pick<EmployeeOverview, "balance" | "date">) {
  const lang = useLanguage();
  const t = EMPLOYEE_COPY[lang];
  const days = (n: number) => new Intl.NumberFormat(lang).format(n) + " " + (Math.abs(n) === 1 ? t.day : t.days);
  return (
    <section className="@container group leave relative isolate flex min-h-[260px] flex-col items-start justify-center overflow-hidden rounded-2xl bg-[#063e3c] p-6 text-white sm:min-h-[292px] sm:p-7">
      <div className="absolute inset-0 -z-10 transition-transform duration-700 ease-out motion-safe:group-hover:scale-[1.015]">
        <Landscape />
        <div className="absolute inset-0 bg-linear-to-r from-[#053e3c] via-[#053e3c]/75 to-transparent @min-[430px]:hidden" />
      </div>
      <h2 className="flex items-center gap-2.5 text-[15px] font-medium @max-[330px]:max-w-40">
        <CalendarDays className="size-[18px] shrink-0" aria-hidden />
        {t.leave}
      </h2>
      {balance ? (
        <p className="mt-4 flex flex-wrap items-baseline gap-x-3 font-semibold">
          <span className="tabular text-[56px] leading-none tracking-[-0.045em] sm:text-[60px]">
            {new Intl.NumberFormat(lang).format(balance.remaining)}
          </span>
          <span className="text-2xl">{Math.abs(balance.remaining) === 1 ? t.day : t.days}</span>
        </p>
      ) : (
        <p className="my-4 text-lg">{t.noBalance}</p>
      )}
      <p className="mt-2 text-sm">
        {t.balanceAsOf} {formatDate(date, lang, { day: "numeric", month: "long", year: "numeric" })}
      </p>
      <Detail
        panel="leave"
        title={t.calculation}
        description={t.leave + " · " + date.slice(0, 4)}
        trigger={
          <Button size="lg" className="mt-6 border-0 bg-white text-wall hover:bg-white/90 focus-visible:outline-white">
            {t.calculate}
          </Button>
        }
      >
        {balance ? (
          <>
            <dl className="divide-y divide-border">
              {(
                [
                  [t.acquired, balance.accrued],
                  [t.carried, balance.carried],
                  [t.taken, -balance.taken],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="flex flex-wrap justify-between gap-2 py-3">
                  <dt>{label}</dt>
                  <dd className="tabular font-medium">
                    {value > 0 ? "+" : ""}
                    {days(value || 0)}
                  </dd>
                </div>
              ))}
              <div className="flex flex-wrap justify-between gap-2 pt-5 text-base font-semibold text-primary">
                <dt>{t.remaining}</dt>
                <dd>{days(balance.remaining)}</dd>
              </div>
            </dl>
            <p className="leading-relaxed text-muted-foreground">{t.rule}</p>
          </>
        ) : (
          <p>{t.noBalance}</p>
        )}
      </Detail>
    </section>
  );
}

function Upcoming({ events }: Pick<EmployeeOverview, "events">) {
  const lang = useLanguage();
  const t = EMPLOYEE_COPY[lang];
  return (
    <Card className="gap-1 pb-3 sm:pb-3">
      <CardTitle>{t.upcoming}</CardTitle>
      {!events.length && <EmptyState title={t.noEvents} icon={CalendarDays} />}
      <ul className="grid grow divide-y divide-border">
        {events.map((event, i) => {
          const title = event.kind === "training" ? event.title : t.events[event.kind];
          const detail =
            "start" in event
              ? formatDate(event.start, lang, { day: "numeric", month: "short" }) + " – " + formatDate(event.end, lang)
              : event.kind === "training"
                ? t.scheduled
                : t.calendar + " · " + event.date.slice(0, 4);
          return (
            <li key={i}>
              <Dialog>
                <DialogTrigger asChild>
                  <button className="group flex h-full min-h-[72px] w-full items-center gap-3 rounded-lg py-2 text-left hover:text-primary">
                    <time
                      dateTime={event.date}
                      className={cn(
                        "flex size-[46px] shrink-0 flex-col items-center justify-center rounded-xl",
                        event.kind === "review"
                          ? "bg-info-wash text-info"
                          : event.kind === "yearEnd"
                            ? "bg-violet-wash text-violet"
                            : "bg-accent text-accent-foreground",
                      )}
                    >
                      <span className="tabular text-base leading-5 font-semibold">{event.date.slice(-2)}</span>
                      <span className="text-meta">{formatDate(event.date, lang, { month: "short" })}</span>
                    </time>
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-semibold transition-colors">{title}</span>
                      <span className="text-ui text-muted-foreground">{detail}</span>
                    </span>
                    <ChevronRight
                      className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                      aria-hidden
                    />
                  </button>
                </DialogTrigger>
                <DialogContent closeLabel={t.close}>
                  <DialogTitle>{title}</DialogTitle>
                  <DialogDescription>{formatDate(event.date, lang, { dateStyle: "full" })}</DialogDescription>
                  <p className="leading-relaxed">
                    {event.kind === "review"
                      ? t.payRule
                      : event.kind === "yearEnd"
                        ? t.yearRule
                        : event.kind === "training"
                          ? t.scheduled
                          : t.approved + " · " + detail}
                  </p>
                  <Ask topic={event.kind === "review" ? "pay" : event.kind === "training" ? "training" : "leave"} />
                </DialogContent>
              </Dialog>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

const linkStyle =
  "self-start text-primary hover:underline underline-offset-4 -ml-1 px-1 h-auto min-h-9 text-sm font-semibold";

function Training({ training }: Pick<EmployeeOverview, "training">) {
  const lang = useLanguage();
  const t = EMPLOYEE_COPY[lang];
  const { sessions, completed, percent } = training;
  return (
    <Card className="gap-4">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>{t.courses}</CardTitle>
        {percent !== null && (
          <Badge variant="success">{completed === sessions.length ? t.completed : t.progress}</Badge>
        )}
      </div>
      {percent !== null ? (
        <>
          <div className="flex items-center gap-3">
            <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-violet-wash text-violet">
              <GraduationCap aria-hidden className="size-5" />
            </span>
            <div>
              <h3 className="text-[15px] font-semibold">{t.track}</h3>
              <p className="mt-0.5 text-ui text-muted-foreground">
                {t.lastSession} {formatDate(sessions[0]!.date, lang)}
              </p>
            </div>
          </div>
          <div className="space-y-2.5">
            <div className="flex justify-between gap-3 font-medium">
              <span>{t.finished(completed, sessions.length)}</span>
              <span className="tabular shrink-0 font-semibold">{percent} %</span>
            </div>
            <div
              role="progressbar"
              aria-label={t.courses}
              aria-valuenow={percent}
              className="h-2 overflow-hidden rounded-full bg-muted"
            >
              <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: percent + "%" }} />
            </div>
          </div>
        </>
      ) : (
        <p className="text-muted-foreground">{t.noCourses}</p>
      )}
      <Detail
        panel="training"
        title={t.courses}
        description={t.trainingRule}
        trigger={
          <Button variant="quiet" className={cn(linkStyle, "mt-auto")}>
            {t.sessions}
          </Button>
        }
      >
        {sessions.length ? (
          <ul className="divide-y divide-border">
            {sessions.map((item, i) => (
              <li key={i} className="space-y-2 py-3">
                <p className="font-medium">{item.title}</p>
                <div className="flex flex-wrap items-center justify-between gap-2 text-ui text-muted-foreground">
                  {formatDate(item.date, lang)}
                  <Badge variant={item.status === "completed" ? "success" : "neutral"}>{t.statuses[item.status]}</Badge>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p>{t.noCourses}</p>
        )}
      </Detail>
    </Card>
  );
}

function Salary() {
  const lang = useLanguage();
  const t = EMPLOYEE_COPY[lang];
  const [value, setValue] = useState<number | "hidden" | "loading" | "error">("hidden");
  const attempt = useRef(0);
  const shown = typeof value === "number";
  useEffect(() => {
    function hide() {
      attempt.current++;
      setValue("hidden");
    }
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", hide);
    };
  }, []);
  async function toggle() {
    if (shown) return setValue("hidden");
    const current = ++attempt.current;
    setValue("loading");
    try {
      const result = await revealSalary();
      if (current === attempt.current) setValue(result ?? "error");
    } catch {
      if (current === attempt.current) setValue("error");
    }
  }
  return (
    <>
      <div className="flex items-center gap-2">
        <span aria-live="polite" className="tabular text-[26px] font-semibold tracking-tight">
          {shown ? (
            euros(value, lang)
          ) : (
            <>
              <span aria-hidden>•••••• €</span>
              <span className="sr-only">{value === "loading" ? t.loading : t.hidden}</span>
            </>
          )}
        </span>
        <Button
          size="icon"
          variant="ghost"
          className="size-11 text-foreground"
          onClick={toggle}
          disabled={value === "loading"}
          aria-label={shown ? t.hide : t.show}
          aria-pressed={shown}
        >
          {value === "loading" ? (
            <LoaderCircle className="size-[18px] animate-spin" />
          ) : shown ? (
            <EyeOff className="size-[18px]" />
          ) : (
            <Eye className="size-[18px]" />
          )}
        </Button>
      </div>
      {value === "error" && (
        <p role="alert" className="text-ui text-alert">
          {t.failure}
        </p>
      )}
    </>
  );
}

function Compensation({ bands, grade }: Pick<EmployeeOverview, "bands" | "grade">) {
  const lang = useLanguage();
  const t = EMPLOYEE_COPY[lang];
  return (
    <Card className="gap-4">
      <div className="flex items-center justify-between">
        <CardTitle>{t.pay}</CardTitle>
        <span className="grid size-10 place-items-center rounded-lg bg-accent text-accent-foreground">
          <Wallet className="size-[18px]" aria-hidden />
        </span>
      </div>
      <div className="space-y-1">
        <Salary />
        <p className="text-sm text-muted-foreground">
          {t.basis}
          {grade && " · " + t.band + " " + grade}
        </p>
      </div>
      <div className="mt-auto border-t border-border pt-3">
        <Detail
          panel="pay"
          title={t.gridTitle}
          description={t.range}
          trigger={
            <Button variant="quiet" className={linkStyle}>
              {t.grid}
            </Button>
          }
        >
          {bands.length ? (
            <table className="tabular w-full text-right text-ui">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="pb-3 text-left font-medium">{t.band}</th>
                  <th className="pb-3 font-medium">{t.minimum}</th>
                  <th className="pb-3 pr-2 font-medium">{t.maximum}</th>
                </tr>
              </thead>
              <tbody>
                {bands.map((band) => (
                  <tr
                    key={band.grade}
                    className={cn(
                      "border-t border-border",
                      band.grade === grade && "bg-accent font-semibold text-accent-foreground",
                    )}
                  >
                    <th scope="row" className="py-3 pl-2 text-left">
                      {band.grade}
                      {band.grade === grade && <span className="block text-label font-normal">{t.yourBand}</span>}
                    </th>
                    <td>{euros(band.minimum, lang)}</td>
                    <td className="pr-2">{euros(band.maximum, lang)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>{t.noGrid}</p>
          )}
        </Detail>
      </div>
    </Card>
  );
}

export function EmployeeDashboard({ firstName, data }: { firstName: string; data: EmployeeOverview }) {
  const lang = useLanguage();
  const t = EMPLOYEE_COPY[lang];
  return (
    <div className="@container mx-auto max-w-[1200px] space-y-5 px-4 py-6 sm:px-7 sm:py-8 xl:px-10">
      <DashboardHeader title={t.welcome + ", " + firstName} subtitle={t.subtitle} date={data.date} />
      <div className="grid gap-5 @min-[740px]:grid-cols-[minmax(0,1.44fr)_minmax(320px,1fr)]">
        <Leave balance={data.balance} date={data.date} />
        <Upcoming events={data.events} />
        <Training training={data.training} />
        <Compensation grade={data.grade} bands={data.bands} />
      </div>
      <Ask topic="leave" />
      <footer className="flex flex-col items-start gap-x-1.5 text-ui text-muted-foreground sm:flex-row sm:flex-wrap sm:items-center">
        <span>
          {t.demo}
          <span aria-hidden className="max-sm:hidden"> ·</span>
        </span>
        <Dialog>
          <DialogTrigger className="min-h-10 font-semibold text-primary underline-offset-4 hover:underline">{t.sources}</DialogTrigger>
          <DialogContent closeLabel={t.close}>
            <DialogTitle>{t.sources}</DialogTitle>
            <DialogDescription>{t.sourceText}</DialogDescription>
            <p className="leading-relaxed">{t.policies}</p>
          </DialogContent>
        </Dialog>
      </footer>
    </div>
  );
}

"use client";

import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  GraduationCap,
  Minus,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Lang } from "@/components/assistant/types";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { EmptyState } from "@/components/ui/state";
import { localHref } from "@/components/workspace/navigation";
import { DashboardHeader, DashboardAsk, focusDashboardNavigation } from "@/components/workspace/dashboard";
import { useLanguage } from "@/components/workspace/use-language";
import { cn } from "@/lib/utils";
import type { Availability, ManagerOverview, Member } from "@/server/services/manager-overview";
import { TEAM_COPY, type Topic } from "./copy";

type Panel = "team" | "availability" | "courses";
type ScheduleProps = { data: ManagerOverview; lang: Lang };
const colors = {
  available: "bg-accent/70 text-accent-foreground",
  away: "bg-caution-wash text-caution",
  training: "bg-violet-wash text-violet",
};
const symbols = { available: Check, away: Minus, training: GraduationCap };

function dateLabel(
  value: string,
  lang: Lang,
  fields: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" },
) {
  return new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", { ...fields, timeZone: "UTC" }).format(
    new Date(value),
  );
}

function Mark({ status, lang }: { status: Availability; lang: Lang }) {
  const Icon = symbols[status];
  return (
    <span className={cn("flex h-7 min-w-6 items-center justify-center rounded-sm", colors[status])}>
      <Icon aria-hidden className="size-3.5" />
      <span className="sr-only">{TEAM_COPY[lang][status]}</span>
    </span>
  );
}

function Ask({ data, lang, topic }: ScheduleProps & { topic: Topic }) {
  const t = TEAM_COPY[lang];
  return <DashboardAsk topic={topic} week={data.week.days[0]}>{t.prompts[topic]}</DashboardAsk>;
}

function Stat({
  icon: Icon,
  tone,
  label,
  value,
  detail,
}: {
  icon: LucideIcon;
  tone: string;
  label: string;
  value: ReactNode;
  detail: string;
}) {
  return (
    <Card className="gap-0 rounded-xl px-1.5 py-2.5 @min-[330px]:px-2.5 @min-[440px]:p-4 @min-[620px]:rounded-2xl sm:p-5">
      <h2 className="flex flex-col items-start gap-1.5 text-meta font-semibold @min-[620px]:flex-row @min-[620px]:items-center @min-[620px]:gap-3 @min-[620px]:text-sm">
        <span className={cn("grid size-7 place-items-center rounded-lg @min-[620px]:size-9", tone)}>
          <Icon aria-hidden className="size-[17px]" />
        </span>
        {label}
      </h2>
      <p className="tabular mt-3 text-xl leading-tight font-semibold tracking-tight @min-[440px]:text-2xl @min-[620px]:mt-4 @min-[620px]:text-[30px]">
        {value}
      </p>
      <p className="mt-1 text-meta text-muted-foreground first-letter:uppercase @max-[620px]:sr-only @min-[620px]:text-ui">{detail}</p>
    </Card>
  );
}

function Initials({ member }: { member: Member }) {
  return (
    <Avatar aria-hidden>
      <AvatarFallback>
        {member.name
          .split(" ")
          .slice(0, 2)
          .map((s) => s[0])
          .join("")}
      </AvatarFallback>
    </Avatar>
  );
}

function Progress({ member, lang }: { member: Member; lang: Lang }) {
  const t = TEAM_COPY[lang];
  if (!member.total) return <span className="text-ui text-muted-foreground">{t.missing}</span>;
  return (
    <span className="block space-y-2">
      <span className="block text-ui text-muted-foreground">{t.completed(member.completed, member.total)}</span>
      <progress
        aria-label={t.trainingTitle}
        className="block h-1.5 w-full overflow-hidden rounded-full bg-muted accent-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
        value={member.completed}
        max={member.total}
      />
    </span>
  );
}

function focusTitle(node: HTMLElement | null) {
  node?.focus();
}

function MemberDetails({ member, data, lang }: ScheduleProps & { member: Member }) {
  const t = TEAM_COPY[lang];
  return (
    <>
      <div className="flex items-center gap-3 pr-6">
        <Initials member={member} />
        <div>
          <SheetTitle className="text-xl font-semibold outline-none" tabIndex={-1} ref={focusTitle}>
            {member.name}
          </SheetTitle>
          <SheetDescription className="mt-1 text-ui text-muted-foreground">
            {[member.job, member.site].filter(Boolean).join(" · ") || t.employee}
          </SheetDescription>
        </div>
      </div>
      <div>
        <h3 className="mb-3 font-semibold">{t.availability}</h3>
        <ul className="divide-y divide-border">
          {data.week.days.map((date, i) => {
            const status = member.days[i]!;
            return (
              <li key={date} className="flex items-center justify-between gap-2 py-2.5">
                <span className="first-letter:uppercase">{dateLabel(date, lang)}</span>
                <span className={cn("rounded-md px-2.5 py-1 text-ui font-medium", colors[status])}>{t[status]}</span>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="space-y-3">
        <h3 className="font-semibold">{t.progress}</h3>
        <Progress member={member} lang={lang} />
      </div>
      <p className="text-ui text-muted-foreground">{t.scope}</p>
    </>
  );
}

function Coverage({ data, lang }: ScheduleProps) {
  const t = TEAM_COPY[lang];
  return (
    <ul className="divide-y divide-border">
      {data.week.days.map((date, i) => {
        const exceptions = data.members.filter((m) => m.days[i] !== "available");
        return (
          <li className="space-y-2 py-4" key={date}>
            <h3 className="flex flex-wrap justify-between gap-1 font-semibold">
              <span className="first-letter:uppercase">{dateLabel(date, lang)}</span>
              {data.summary && (
                <span className="text-ui text-primary">
                  {t.availableOf(data.summary.coverage[i]!.count, data.summary.size)}
                </span>
              )}
            </h3>
            {exceptions.length ? (
              exceptions.map((m, index) => (
                <div key={index} className="flex items-center justify-between gap-2 text-ui">
                  {m.name}
                  <span className={cn("rounded-md px-2 py-1", colors[m.days[i]!])}>{t[m.days[i]!]}</span>
                </div>
              ))
            ) : (
              <p className="text-ui text-muted-foreground">{t.noAway}</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function TeamSheet({
  panel,
  member,
  data,
  lang,
  close,
  onSelect,
  back,
  restoreFocus,
}: ScheduleProps & {
  restoreFocus: () => void;
  back: () => void;
  panel: Panel | null;
  member: Member | null;
  close: () => void;
  onSelect: (member: Member) => void;
}) {
  const t = TEAM_COPY[lang];
  return (
    <Sheet
      open={!!(panel || member)}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent
        closeLabel={t.close}
        className="gap-5 overflow-y-auto bg-card p-6"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        {member ? (
          <>
            {panel && (
              <Button variant="ghost" size="sm" className="self-start" onClick={back}>
                <ChevronLeft aria-hidden />
                {panel === "courses" ? t.progress : t.people}
              </Button>
            )}
            <MemberDetails member={member} data={data} lang={lang} />
          </>
        ) : (
          <>
            <div className="space-y-2 pr-5">
              <SheetTitle className="text-xl font-semibold outline-none" tabIndex={-1} ref={focusTitle}>
                {panel === "courses" ? t.progress : panel === "availability" ? t.absentTitle : t.people}
              </SheetTitle>
              <SheetDescription className="leading-relaxed text-muted-foreground">
                {panel === "courses"
                  ? t.coursesRule + " " + dateLabel(data.date, lang, { dateStyle: "long" }) + "."
                  : panel === "availability"
                    ? t.rules
                    : t.scope}
              </SheetDescription>
            </div>
            {panel === "availability" ? (
              <Coverage data={data} lang={lang} />
            ) : (
              <ul className="divide-y divide-border">
                {data.members.map((person, i) => (
                  <li key={i}>
                    <button
                      className="flex w-full items-center gap-3 rounded-lg py-3 text-left hover:text-primary"
                      onClick={() => onSelect(person)}
                    >
                      <Initials member={person} />
                      <span className="min-w-0 flex-1 space-y-1.5">
                        <span className="block font-semibold">{person.name}</span>
                        {panel === "courses" ? (
                          <Progress member={person} lang={lang} />
                        ) : (
                          <span className="block text-ui text-muted-foreground">{person.job}</span>
                        )}
                      </span>
                      <ChevronRight className="size-4" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        <Ask data={data} lang={lang} topic={panel === "courses" ? "courses" : "absences"} />
      </SheetContent>
    </Sheet>
  );
}

function WeekControls({ data, lang }: ScheduleProps) {
  const t = TEAM_COPY[lang];
  const { days, previous, next } = data.week;
  // ICU versions differ on the spaces surrounding the range separator.
  const range = new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
    .formatRange(new Date(days[0]!), new Date(days[4]!))
    .replace(/\s*–\s*/g, " – ");
  const jump = (week: string) => localHref("/overview?week=" + week, lang);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button size="icon" className="size-9 rounded-lg pointer-coarse:size-10" asChild>
        <Link prefetch={false} scroll={false} aria-label={t.previous} href={jump(previous)}>
          <ChevronLeft />
        </Link>
      </Button>
      <span aria-live="polite" className="tabular min-w-0 px-1 text-ui font-semibold">
        {range}
      </span>
      <Button size="icon" className="size-9 rounded-lg pointer-coarse:size-10" asChild>
        <Link prefetch={false} scroll={false} aria-label={t.next} href={jump(next)}>
          <ChevronRight />
        </Link>
      </Button>
      {days.includes(data.date) ? (
        <span className="ml-auto rounded-full bg-accent @max-[352px]:sr-only px-3 py-1.5 text-meta font-medium text-accent-foreground">
          {t.currentWeek}
        </span>
      ) : (
        <Button size="sm" variant="secondary" className="ml-auto rounded-full" asChild>
          <Link prefetch={false} scroll={false} href={localHref("/overview", lang)} aria-label={t.reset}>
            {t.currentWeek}
          </Link>
        </Button>
      )}
    </div>
  );
}

function Calendar({
  data,
  lang,
  onSelect,
  onDay,
  selected,
}: ScheduleProps & {
  onSelect: (member: Member) => void;
  onDay: (index: number) => void;
  selected: number | null;
}) {
  const t = TEAM_COPY[lang];
  const coverage = selected === null ? null : data.summary?.coverage[selected];
  return (
    <Card className="@container gap-4 max-sm:px-3">
      <CardTitle className="flex items-center justify-between">
        {t.schedule}
        <CalendarDays aria-hidden className="size-[18px] text-muted-foreground" />
      </CardTitle>
      <WeekControls data={data} lang={lang} />
      <div aria-live="polite" className="empty:hidden rounded-lg bg-accent px-3 py-2 text-ui font-medium text-accent-foreground @min-[800px]/page:hidden">
        {coverage && data.summary && (
          <span>
            {dateLabel(coverage.date, lang)} · {t.availableOf(coverage.count, data.summary.size)}
          </span>
        )}
      </div>
      <table className="w-full table-fixed text-center text-ui">
        <caption className="sr-only">
          {t.schedule} · {t.week} {data.week.days[0]}
        </caption>
        <thead>
          <tr>
            <th
              scope="col"
              className="w-[36%] text-left text-meta font-medium text-muted-foreground @min-[430px]:w-[27%]"
            >
              {t.employee}
            </th>
            {data.week.days.map((date, i) => (
              <th key={date} scope="col" className="px-0.5 pb-1">
                <button
                  aria-label={dateLabel(date, lang, { dateStyle: "full" })}
                  aria-pressed={selected === i}
                  aria-current={date === data.date ? "date" : undefined}
                  onClick={() => onDay(i)}
                  className="group flex min-h-10 w-full flex-col items-center justify-center gap-0.5 rounded-md text-meta font-semibold text-primary transition-colors first-letter:uppercase hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground @min-[430px]:flex-row @min-[430px]:gap-1 @min-[430px]:text-ui"
                >
                  <span className="first-letter:uppercase">{dateLabel(date, lang, { weekday: "short" })}</span>
                  <span
                    className={cn(
                      "tabular rounded-[5px] px-1",
                      date === data.date &&
                        "bg-primary/12 group-aria-pressed:bg-primary-foreground/20 dark:bg-primary/20",
                    )}
                  >
                    {Number(date.slice(-2))}
                  </span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.members.map((member, index) => (
            <tr key={index} className="group">
              <th scope="row" className="pr-1 text-left">
                <button
                  aria-label={t.profile + " " + member.name}
                  aria-haspopup="dialog"
                  onClick={() => onSelect(member)}
                  className="min-h-8 w-full rounded-sm py-1 text-left pointer-coarse:min-h-10 text-meta leading-tight font-medium wrap-anywhere transition-colors group-hover:text-primary hover:underline @min-[430px]:text-ui"
                >
                  {member.name}
                </button>
              </th>
              {member.days.map((status, i) => (
                <td key={i} className={cn("p-0.5 @min-[430px]:px-[3px]", selected === i && "bg-primary/10")}>
                  <Mark status={status} lang={lang} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ul
        aria-label={t.availability}
        className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-meta text-muted-foreground @min-[430px]:text-ui"
      >
        {(["available", "away", "training"] as const).map((s) => {
          const Icon = symbols[s];
          return (
            <li key={s} className="flex items-center gap-1.5">
              <span className={cn("grid size-5 place-items-center rounded", colors[s])}>
                <Icon aria-hidden className="size-3.5" />
              </span>
              {t[s]}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Spotlight({
  data,
  lang,
  selected,
  open,
}: ScheduleProps & { selected: number | null; open: (panel: Panel) => void }) {
  const t = TEAM_COPY[lang];
  const days = data.summary?.coverage ?? [];
  const future = days.filter((day) => day.date >= data.date);
  const past = !future.length;
  const watch = selected !== null ? days[selected] : [...(past ? days : future)].sort((a, b) => a.count - b.count)[0];
  const full = watch?.count === data.members.length;
  const involved = data.members.filter((member) => watch && member.days[watch.index] !== "available");
  return (
    <Card className="gap-5">
      <CardTitle>{selected !== null ? t.availability : past ? t.past : t.forecast}</CardTitle>
      <div className="space-y-3" aria-live="polite">
        <span
          className={cn(
            "grid size-12 place-items-center rounded-xl",
            full ? "bg-accent text-primary" : "bg-caution-wash text-caution",
          )}
        >
          {full ? <Check aria-hidden className="size-5" /> : <Clock3 aria-hidden className="size-5" />}
        </span>
        {watch && data.summary ? (
          <>
            <h3 className="text-lg font-semibold tracking-tight first-letter:uppercase">
              {dateLabel(watch.date, lang)} · {t.availableOf(watch.count, data.summary.size)}
            </h3>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {selected !== null
                ? involved.length
                  ? involved.map((p) => p.name + " (" + t[p.days[watch.index]!] + ")").join(" · ")
                  : t.noAway
                : full
                  ? t.full
                  : past
                    ? t.historical
                    : t.warning}
            </p>
          </>
        ) : (
          <p className="text-muted-foreground">{t.threshold}</p>
        )}
      </div>
      <Button size="lg" className="self-start" onClick={() => open("availability")}>
        {t.view}
      </Button>
      <div className="mt-auto border-t border-border pt-4">
        <CardTitle>{t.progress}</CardTitle>
        <button
          className="mt-1 flex min-h-20 w-full items-center gap-3 rounded-lg py-3 text-left hover:text-primary"
          onClick={() => open("courses")}
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-violet-wash text-violet">
            <GraduationCap className="size-[18px]" aria-hidden />
          </span>
          <span className="flex-1">
            <span className="block font-semibold">
              {data.training ? t.completed(data.training.completed, data.training.total) : t.details}
            </span>
            {data.training && (
              <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full bg-violet" style={{ width: data.training.percent + "%" }} />
              </span>
            )}
          </span>
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
        </button>
        <button
          className="flex min-h-[72px] w-full items-center gap-3 border-t border-border pt-3 text-left hover:text-primary"
          onClick={() => open("team")}
        >
          <span className="grid size-10 place-items-center rounded-xl bg-accent text-primary">
            <Users className="size-[18px]" aria-hidden />
          </span>
          <span className="flex-1">
            <span className="block font-semibold">{t.title}</span>
            <span className="text-ui text-muted-foreground">{t.reports}</span>
          </span>
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
        </button>
      </div>
    </Card>
  );
}

export function TeamDashboard({
  data,
  firstName,
  department,
}: {
  data: ManagerOverview;
  firstName: string;
  department: string | null;
}) {
  const lang = useLanguage();
  const t = TEAM_COPY[lang];
  const params = useSearchParams();
  const requested = params.get("panel");
  const panel = requested === "team" || requested === "courses" || requested === "availability" ? requested : null;
  const [member, setMember] = useState<Member | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const restore = useRef<HTMLElement | null>(null);
  const lastPanel = useRef<Panel | null>(null);
  useEffect(() => {
    if (panel) lastPanel.current = panel;
  }, [panel]);
  const { summary, training } = data;
  function open(value: Panel | Member) {
    if (!panel) restore.current = document.activeElement as HTMLElement;
    if (typeof value === "string") {
      const url = new URL(location.href);
      url.searchParams.set("panel", value);
      window.history.replaceState(null, "", url);
    } else setMember(value);
  }
  function close() {
    setMember(null);
    if (panel) {
      const url = new URL(location.href);
      url.searchParams.delete("panel");
      window.history.replaceState(null, "", url);
    }
  }
  function restoreFocus() {
    if (restore.current?.isConnected) restore.current.focus();
    else focusDashboardNavigation(lastPanel.current);
    restore.current = null;
  }
  return (
    <div className="@container/page @container mx-auto max-w-[1200px] space-y-5 px-4 py-6 sm:px-7 sm:py-8 xl:px-10">
      <DashboardHeader title={t.title} subtitle={t.hello + ", " + firstName + (department ? " · " + department : "")} date={data.date} />
      {data.members.length ? (
        <>
          <div className="grid grid-cols-3 gap-2 @min-[600px]:gap-4">
            <Stat
              icon={Users}
              tone="bg-accent text-primary"
              label={t.team}
              value={summary?.size ?? "—"}
              detail={summary ? t.reports : t.threshold}
            />
            <Stat
              icon={CalendarDays}
              tone="bg-info-wash text-info"
              label={t.availableTitle}
              value={summary ? summary.available + "/" + summary.size : "—"}
              detail={
                summary ? dateLabel(data.date, lang, { weekday: "long", day: "numeric", month: "long" }) : t.threshold
              }
            />
            <Stat
              icon={GraduationCap}
              tone="bg-violet-wash text-violet"
              label={t.trainingTitle}
              value={training ? training.percent + " %" : "—"}
              detail={training ? t.completed(training.completed, training.total) : t.hidden}
            />
          </div>
          <div className="grid gap-5 @min-[800px]:grid-cols-[minmax(0,1.43fr)_minmax(300px,1fr)]">
            <Calendar
              data={data}
              lang={lang}
              onSelect={open}
              onDay={(i) => setSelected(i === selected ? null : i)}
              selected={selected}
            />
            <Spotlight data={data} lang={lang} selected={selected} open={open} />
          </div>
          <Ask data={data} lang={lang} topic="coverage" />
          <TeamSheet
            data={data}
            lang={lang}
            panel={panel}
            member={member && data.members.includes(member) ? member : null}
            restoreFocus={restoreFocus}
            back={() => setMember(null)}
            close={close}
            onSelect={open}
          />
        </>
      ) : (
        <Card>
          <EmptyState icon={Users} title={t.empty} />
        </Card>
      )}
      <footer className="flex flex-col items-start gap-x-1.5 text-ui text-muted-foreground sm:flex-row sm:flex-wrap sm:items-center">
        <span>
          {t.demo}
          <span aria-hidden className="max-sm:hidden"> ·</span>
        </span>
        <Dialog>
          <DialogTrigger className="min-h-10 font-semibold text-primary underline-offset-4 hover:underline">{t.method}</DialogTrigger>
          <DialogContent closeLabel={t.close}>
            <DialogTitle>{t.method}</DialogTitle>
            <DialogDescription>{t.scope}</DialogDescription>
            <p>{t.rules}</p>
            <p>
              {t.coursesRule} {dateLabel(data.date, lang, { dateStyle: "long" })}.
            </p>
            <p>{t.threshold}</p>
          </DialogContent>
        </Dialog>
      </footer>
    </div>
  );
}

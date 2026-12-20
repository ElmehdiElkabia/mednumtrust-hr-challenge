"use client";

import { ArrowRightLeft, BriefcaseBusiness, Building2, ChevronRight, MapPin, Users, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Lang } from "@/components/assistant/types";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/state";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DashboardHeader, DashboardAsk, focusDashboardNavigation } from "@/components/workspace/dashboard";
import { useLanguage } from "@/components/workspace/use-language";
import { cn } from "@/lib/utils";
import type { HrOverview } from "@/server/services/hr-overview";
import { dateLabel, HR_COPY, isMetric, number, percent, type Metric } from "./copy";

const WorkforceChart = dynamic(() => import("./charts").then((m) => m.WorkforceChart), {
  ssr: false,
  loading: () => <Skeleton className="h-full w-full rounded-xl" />,
});
const SitesPie = dynamic(() => import("./charts").then((m) => m.SitesPie), {
  ssr: false,
  loading: () => <Skeleton className="size-full rounded-full" />,
});
const palette = ["var(--color-primary)", "#6979cc", "#eaa754", "#a571b2", "#449db3"];
type Props = { data: HrOverview; lang: Lang };
type Show = (metric: Metric) => void;
const action = "min-h-10 text-ui font-semibold text-primary hover:underline underline-offset-4";
const tile =
  "group flex min-w-0 flex-col rounded-2xl border border-border bg-card text-left shadow-panel transition-colors hover:border-primary/50";
// Titles share the height of the tallest header action so paired cards line up.
const header = "flex flex-wrap items-center justify-between gap-x-2 border-b border-border pb-3";
const headerTitle = "flex min-h-10 items-center";
const figure = "tabular text-2xl leading-tight font-semibold tracking-tight @min-[600px]:text-[30px]";

function Ask({ metric, lang }: { metric: Metric; lang: Lang }) {
  const t = HR_COPY[lang];
  return <DashboardAsk topic={metric}>{t.prompts[metric]}</DashboardAsk>;
}

function Evolution({ data, lang }: Props) {
  const [months, setMonths] = useState(12);
  const t = HR_COPY[lang];
  const series = data.history.slice(-months);
  const start = series[0];
  const end = series.at(-1);
  const change = start && end ? end.count - start.count : null;
  return (
    <Card className="gap-2 px-3 @min-[560px]:px-6">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <CardTitle>{t.trend}</CardTitle>
        <div role="group" aria-label={t.period} className="flex gap-2">
          {[6, 12].map((n) => (
            <button
              type="button"
              key={n}
              onClick={() => setMonths(n)}
              aria-pressed={months === n}
              className="min-h-9 rounded-full border border-border px-3 text-ui font-semibold transition-colors hover:border-primary/50 aria-pressed:border-primary/40 aria-pressed:bg-accent aria-pressed:text-accent-foreground"
            >
              {n} {t.months}
            </button>
          ))}
        </div>
      </div>
      {start && change !== null ? (
        <>
          <div aria-live="polite" className="flex flex-wrap items-center gap-2.5 text-ui text-muted-foreground">
            <Badge className="tabular text-ui" variant={change < 0 ? "warning" : change === 0 ? "neutral" : "success"}>
              {change > 0 ? "+" : ""}
              {change} {t.employees}
            </Badge>
            {t.since} {dateLabel(start.date, lang)}
          </div>
          <div className="h-52 min-w-0 @min-[560px]:h-[222px]">
            <WorkforceChart series={series} lang={lang} />
          </div>
          <ul className="sr-only" aria-label={t.trend}>
            {series.map((point) => (
              <li key={point.date}>
                {dateLabel(point.date, lang)} · {point.count}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <EmptyState title={t.noHistory} />
      )}
    </Card>
  );
}

function MetricTile({
  icon: Icon,
  label,
  shortLabel = label,
  count,
  detail,
  tone,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  shortLabel?: string;
  count: number;
  detail: string;
  tone: string;
  onClick: () => void;
}) {
  const lang = useLanguage();
  return (
    <button
      className={cn(tile, "gap-1 p-2.5 @max-[410px]:rounded-xl @min-[600px]:gap-1.5 @min-[600px]:p-5")}
      onClick={onClick}
      aria-haspopup="dialog"
    >
      <span className="flex w-full flex-col items-start gap-2 text-meta font-semibold @min-[600px]:flex-row @min-[600px]:items-center @min-[600px]:gap-3 @min-[600px]:text-sm">
        <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg @min-[600px]:size-9", tone)}>
          <Icon className="size-[17px]" aria-hidden />
        </span>
        <span className="@max-[410px]:sr-only">{label}</span>
        <span aria-hidden className="@min-[410px]:hidden">
          {shortLabel}
        </span>
        <ChevronRight
          className="ml-auto hidden size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary @min-[600px]:block"
          aria-hidden
        />
      </span>
      <span className={cn(figure, "mt-1 @min-[600px]:mt-2")}>{number(count, lang)}</span>
      <span className="text-ui text-muted-foreground @max-[600px]:sr-only">{detail}</span>
    </button>
  );
}

function Departments({ data, lang, show }: Props & { show: Show }) {
  const t = HR_COPY[lang];
  const rows = data.departments.slice(0, 5);
  const peak = rows[0]?.count;
  return (
    <Card className="gap-3">
      <div className={header}>
        <CardTitle className={headerTitle}>{t.byDepartment}</CardTitle>
        {peak ? (
          <button className={action} onClick={() => show("departments")} aria-haspopup="dialog">
            {t.all} {data.departments.length}
          </button>
        ) : null}
      </div>
      {peak ? (
        <>
          <ul>
            {rows.map((row, i) => (
              <li key={i}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      onClick={() => show("departments")}
                      className="group block w-full rounded-sm py-2 text-left text-sm font-semibold hover:text-primary"
                    >
                      <span className="flex items-center justify-between gap-3">
                        {row.name}
                        <span className="tabular">{row.count}</span>
                      </span>
                      <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-muted">
                        <span
                          className="block h-full rounded-full bg-primary/90 group-hover:bg-primary"
                          style={{ width: (100 * row.count) / peak + "%" }}
                        />
                      </span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>
                    {percent((row.count * 100) / data.workforce.active, lang)} {t.share}
                  </TooltipContent>
                </Tooltip>
              </li>
            ))}
          </ul>
          {rows.length === 5 && <p className="mt-auto text-ui text-muted-foreground">{t.largest}</p>}
        </>
      ) : (
        <EmptyState title={t.noWorkforce} />
      )}
    </Card>
  );
}

function Sites({ data, lang, show }: Props & { show: Show }) {
  const t = HR_COPY[lang];
  const sites = data.sites.map((site, i) => ({ ...site, fill: palette[i % palette.length]! }));
  const total = data.workforce.active;
  const compare = () => show("sites");
  return (
    <Card className="@container gap-4">
      <div className={header}>
        <CardTitle className={headerTitle}>{t.bySite}</CardTitle>
      </div>
      {total && sites.length ? (
        <>
          <div className="flex flex-1 flex-col items-center gap-4 @min-[318px]:flex-row @min-[560px]:justify-center @min-[560px]:gap-12">
            <div className="relative size-[174px] shrink-0">
              <SitesPie sites={sites} total={total} lang={lang} show={compare} />
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center"
              >
                <span className="tabular text-[30px] leading-tight font-semibold tracking-tight">{total}</span>
                <span className="text-ui text-muted-foreground">{t.employees}</span>
              </div>
            </div>
            <ul className="w-full min-w-0 flex-1 @min-[560px]:max-w-72">
              {sites.map((site, i) => (
                <li key={i}>
                  <button
                    aria-haspopup="dialog"
                    className="flex min-h-11 w-full items-center gap-2.5 rounded-md text-sm font-semibold hover:text-primary"
                    onClick={compare}
                  >
                    <span
                      aria-hidden
                      className="size-2.5 shrink-0 rounded-[3px]"
                      style={{ backgroundColor: site.fill }}
                    />
                    <span className="text-left wrap-anywhere">{site.city}</span>
                    <span className="tabular ml-auto">{site.count}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className="border-t border-border pt-3">
            <button aria-haspopup="dialog" className={action} onClick={compare}>
              {t.compare}
            </button>
          </div>
        </>
      ) : (
        <EmptyState title={t.noWorkforce} />
      )}
    </Card>
  );
}

function DetailRows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="divide-y divide-border">
      {rows.map(([label, value], i) => (
        <div key={i} className="flex items-baseline justify-between gap-4 py-3">
          <dt>{label}</dt>
          <dd className="tabular shrink-0 font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function rate(data: HrOverview, lang: Lang) {
  return data.turnover === null ? HR_COPY[lang].unavailable : percent(data.turnover, lang);
}

function Details({ data, lang, metric }: Props & { metric: Metric }) {
  const t = HR_COPY[lang];
  const jobs = data.recruitment;
  const title = {
    workforce: t.workforce,
    departments: t.byDepartment,
    sites: t.bySite,
    analytics: t.analytics,
    recruitment: t.hiring,
  }[metric];
  return (
    <>
      <div className="space-y-2 pr-6">
        <SheetTitle className="text-xl font-semibold tracking-tight">{title}</SheetTitle>
        <SheetDescription className="text-ui text-muted-foreground">
          MedNumTrust · {dateLabel(data.date, lang)}
        </SheetDescription>
      </div>
      {metric === "workforce" && (
        <>
          <DetailRows
            rows={[
              [t.workforce, data.workforce.active],
              [t.onLeave, data.workforce.onLeave],
            ]}
          />
          <h3 className="font-semibold">{t.trend}</h3>
          <p className="text-ui text-muted-foreground">{t.historyRule}</p>
          {data.history.length ? (
            <DetailRows rows={data.history.map((p) => [dateLabel(p.date, lang), p.count])} />
          ) : (
            <EmptyState title={t.noHistory} />
          )}
        </>
      )}
      {(metric === "sites" || metric === "departments") && (
        <>
          <p className="text-ui text-muted-foreground">{t.basis}</p>
          {data.workforce.active && data[metric].length ? (
            <DetailRows
              rows={data[metric].map((row) => [
                row.name,
                <>
                  {row.count}{" "}
                  <span className="ml-2 inline-block min-w-14 text-right text-ui font-normal text-muted-foreground">
                    {percent((100 * row.count) / data.workforce.active, lang)}
                  </span>
                </>,
              ])}
            />
          ) : (
            <EmptyState title={t.noWorkforce} />
          )}
        </>
      )}
      {metric === "analytics" && (
        <>
          <h3 className="font-semibold">{t.turnover}</h3>
          <DetailRows
            rows={[
              [t.opening, data.history[0]?.count ?? t.unavailable],
              [t.departures, data.workforce.departures],
              [t.turnover, rate(data, lang)],
            ]}
          />
          <p className="text-ui text-muted-foreground">{t.turnoverRule}</p>
        </>
      )}
      {(metric === "analytics" || metric === "recruitment") && (
        <>
          {metric === "analytics" && <h3 className="font-semibold">{t.hiring}</h3>}
          {jobs ? (
            <>
              <DetailRows
                rows={[
                  [t.postings, jobs.postings],
                  [t.vacancies, jobs.vacancies],
                  [t.filled + " · " + t.year, jobs.filled],
                  [t.fillTime, jobs.days === null ? t.unavailable : number(jobs.days, lang) + " " + t.days],
                ]}
              />
              <p className="text-ui text-muted-foreground">{t.jobsRule}</p>
            </>
          ) : (
            <EmptyState title={t.noJobs} />
          )}
        </>
      )}
      <Ask metric={metric} lang={lang} />
    </>
  );
}

function SecondaryTile({
  icon: Icon,
  tone,
  label,
  onClick,
  children,
}: {
  icon: LucideIcon;
  tone: string;
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button onClick={onClick} className={cn(tile, "gap-1.5 p-5")} aria-haspopup="dialog">
      <span className="flex w-full items-center gap-3 text-sm font-semibold">
        <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", tone)}>
          <Icon className="size-[17px]" aria-hidden />
        </span>
        {label}
        <ChevronRight
          aria-hidden
          className="ml-auto size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
        />
      </span>
      {children}
    </button>
  );
}

function Analytics({ data, lang, show }: Props & { show: Show }) {
  const t = HR_COPY[lang];
  const jobs = data.recruitment;
  return (
    <div className="grid gap-4 @min-[600px]:grid-cols-2">
      <SecondaryTile
        icon={ArrowRightLeft}
        tone="bg-caution-wash text-caution"
        label={t.turnover}
        onClick={() => show("analytics")}
      >
        <span className={cn(figure, "mt-2")}>{rate(data, lang)}</span>
        <span className="text-ui text-muted-foreground">
          {data.workforce.departures} {t.departures.toLowerCase()} {t.year}
        </span>
      </SecondaryTile>
      <SecondaryTile
        icon={BriefcaseBusiness}
        tone="bg-accent text-primary"
        label={t.hiring}
        onClick={() => show("recruitment")}
      >
        {jobs ? (
          <>
            <span className="mt-2 flex flex-wrap items-baseline gap-x-2">
              <span className={figure}>{jobs.vacancies}</span>
              <span className="text-sm font-medium">{t.vacancies.toLowerCase()}</span>
            </span>
            <span className="text-ui text-muted-foreground">
              {jobs.postings} {t.postings.toLowerCase()} · {jobs.filled} {t.filled.toLowerCase()} {t.year}
            </span>
          </>
        ) : (
          <span className="text-muted-foreground">{t.noJobs}</span>
        )}
      </SecondaryTile>
    </div>
  );
}

export function HrDashboard({ data }: { data: HrOverview }) {
  const lang = useLanguage();
  const t = HR_COPY[lang];
  const requested = useSearchParams().get("panel");
  const metric = isMetric(requested) ? requested : null;
  const trigger = useRef<HTMLElement | null>(null);
  const lastMetric = useRef<Metric | null>(null);
  useEffect(() => {
    if (metric) lastMetric.current = metric;
  }, [metric]);
  function display(value: Metric | null) {
    const url = new URL(location.href);
    if (value) {
      trigger.current = document.activeElement as HTMLElement;
      url.searchParams.set("panel", value);
    } else url.searchParams.delete("panel");
    window.history.replaceState(null, "", url);
  }
  const countries = new Intl.DisplayNames([lang], { type: "region" });
  const regions = Array.from(new Set(data.sites.map((s) => countries.of(s.country) ?? s.country)));
  const props = { data, lang, show: display };
  return (
    <div className="@container mx-auto max-w-[1200px] space-y-5 px-4 py-6 sm:px-7 sm:py-8 xl:px-10">
      <DashboardHeader title={t.title} subtitle={t.subtitle} date={data.date} />
      <Evolution data={data} lang={lang} />
      <div className="grid grid-cols-3 gap-2 @min-[600px]:gap-4">
        <MetricTile
          icon={Users}
          tone="bg-accent text-primary"
          label={t.workforce}
          shortLabel={lang === "fr" ? "Effectif" : "Active"}
          count={data.workforce.active}
          detail={data.workforce.onLeave + " " + t.onLeave.toLowerCase()}
          onClick={() => display("workforce")}
        />
        <MetricTile
          icon={MapPin}
          tone="bg-info-wash text-info"
          label={t.sites}
          count={data.sites.length}
          detail={new Intl.ListFormat(lang).format(regions)}
          onClick={() => display("sites")}
        />
        <MetricTile
          icon={Building2}
          tone="bg-violet-wash text-violet"
          label={t.departments}
          shortLabel={lang === "fr" ? "Dépts" : "Depts"}
          count={data.departments.length}
          detail={
            data.workforce.active && data.departments[0]
              ? data.departments[0].name + " · " + data.departments[0].count
              : t.noWorkforce
          }
          onClick={() => display("departments")}
        />
      </div>
      <div className="grid gap-5 @min-[880px]:grid-cols-[minmax(0,1.43fr)_minmax(340px,1fr)]">
        <Departments {...props} />
        <Sites {...props} />
      </div>
      <Analytics {...props} />
      <Ask metric="sites" lang={lang} />
      <footer className="flex flex-col items-start gap-x-1.5 text-ui text-muted-foreground sm:flex-row sm:flex-wrap sm:items-center">
        <span>
          {t.demo}
          <span aria-hidden className="max-sm:hidden"> ·</span>
        </span>
        <Dialog>
          <DialogTrigger className={action}>{t.method}</DialogTrigger>
          <DialogContent closeLabel={t.close}>
            <DialogTitle>{t.method}</DialogTitle>
            <DialogDescription>{t.source}</DialogDescription>
            <p>{t.basis}</p>
            <p>{t.historyRule}</p>
            <p>{t.turnoverRule}</p>
            <p>{t.jobsRule}</p>
          </DialogContent>
        </Dialog>
      </footer>
      <Sheet
        open={!!metric}
        onOpenChange={(open) => {
          if (!open) display(null);
        }}
      >
        <SheetContent
          className="gap-5 overflow-y-auto bg-card p-6"
          closeLabel={t.close}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (trigger.current?.isConnected) trigger.current.focus();
            else focusDashboardNavigation(lastMetric.current);
            trigger.current = null;
          }}
        >
          {metric && <Details data={data} lang={lang} metric={metric} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}

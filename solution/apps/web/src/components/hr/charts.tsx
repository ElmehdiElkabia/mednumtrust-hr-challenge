"use client";

import { useId } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  LabelList,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { Lang } from "@/components/assistant/types";
import { useMediaQuery } from "@/components/assistant/use-media-query";
import type { HrOverview } from "@/server/services/hr-overview";
import { dateLabel, HR_COPY, percent } from "./copy";

const primary = "var(--color-primary)";
const paper = "var(--color-card)";
const axis = { fontSize: 12, fill: "var(--color-muted-foreground)" };
const tooltip = {
  backgroundColor: paper,
  color: "var(--color-foreground)",
  border: "1px solid var(--color-border)",
  borderRadius: 10,
  boxShadow: "var(--shadow-panel)",
  fontSize: 13,
  padding: "8px 12px",
};

export function WorkforceChart({ series, lang }: { series: HrOverview["history"]; lang: Lang }) {
  const id = useId();
  const t = HR_COPY[lang];
  const compact = useMediaQuery("(max-width: 700px)", false);
  const counts = series.map((point) => point.count);
  const min = Math.max(0, Math.floor((Math.min(...counts) - 1) / 10) * 10);
  const max = Math.ceil((Math.max(...counts) + 1) / 10) * 10;
  const short = (date: string) => {
    const month = dateLabel(date, lang, { month: "short" });
    return month.charAt(0).toUpperCase() + month.slice(1);
  };
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart
        data={series}
        margin={{ top: 23, bottom: 0, left: 0, right: compact ? 20 : 32 }}
        accessibilityLayer
        title={t.trend}
      >
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={primary} stopOpacity={0.19} />
            <stop offset="100%" stopColor={primary} stopOpacity={0.01} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="var(--color-border)" strokeDasharray="4 5" vertical={false} />
        <XAxis
          dataKey="date"
          tickFormatter={short}
          tick={axis}
          axisLine={false}
          tickLine={false}
          tickMargin={12}
          minTickGap={compact ? 10 : 4}
          interval="preserveStartEnd"
          height={32}
          padding={{ left: compact ? 8 : 22, right: 3 }}
        />
        <YAxis
          tick={axis}
          axisLine={false}
          tickLine={false}
          allowDecimals={false}
          tickMargin={8}
          width={compact ? 40 : 48}
          domain={[min, max]}
          tickCount={4}
        />
        <Tooltip
          contentStyle={tooltip}
          itemStyle={{ color: primary, fontWeight: 600 }}
          cursor={{ stroke: primary, strokeDasharray: "4 4" }}
          labelFormatter={(label) => (typeof label === "string" ? dateLabel(label, lang) : "")}
          isAnimationActive={false}
        />
        <Area
          type="linear"
          dataKey="count"
          name={t.workforce}
          stroke={primary}
          strokeWidth={3}
          fill={`url(#${id})`}
          fillOpacity={1}
          dot={{ r: 4, strokeWidth: 2, fill: paper }}
          activeDot={{ r: 5, fill: primary, stroke: paper }}
          isAnimationActive={false}
        >
          {!compact && (
            <LabelList dataKey="count" position="top" offset={10} fill={primary} fontSize={13} fontWeight={650} />
          )}
        </Area>
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function SitesPie({
  sites,
  total,
  lang,
  show,
}: {
  sites: { name: string; count: number; fill: string }[];
  total: number;
  lang: Lang;
  show: () => void;
}) {
  return (
    <PieChart width={174} height={174} title={HR_COPY[lang].bySite} accessibilityLayer>
      <Pie
        data={sites}
        nameKey="name"
        dataKey="count"
        startAngle={90}
        endAngle={-270}
        cx="50%"
        cy="50%"
        innerRadius={59}
        outerRadius={83}
        stroke={paper}
        strokeWidth={2}
        isAnimationActive={false}
        onClick={show}
        className="cursor-pointer"
      />
      <Tooltip
        isAnimationActive={false}
        contentStyle={tooltip}
        itemStyle={{ color: "var(--color-foreground)" }}
        formatter={(value) => String(value) + " · " + percent((Number(value) * 100) / total, lang)}
      />
    </PieChart>
  );
}

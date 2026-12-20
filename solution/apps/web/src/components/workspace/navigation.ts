import {
  BookOpen,
  Building2,
  CalendarDays,
  CalendarRange,
  ChartNoAxesCombined,
  ContactRound,
  GraduationCap,
  LayoutGrid,
  MapPin,
  PieChart,
  Sparkles,
  Users,
  UserRound,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { DemoRole } from "@/components/auth/copy";
import type { Lang } from "@/components/assistant/types";

type Item = { fr: string; en: string; icon: LucideIcon; href?: string };

// A destination goes live only when it has an implemented, protected route.
// This controls presentation only. The server authorizes each page independently.
const common: Item[] = [
  { fr: "Vue d’ensemble", en: "Overview", icon: LayoutGrid, href: "/overview" },
  { fr: "Assistant RH", en: "AI Assistant", icon: Sparkles, href: "/assistant" },
  { fr: "Annuaire", en: "Company directory", icon: ContactRound },
  { fr: "Base de connaissances", en: "Knowledge base", icon: BookOpen },
];

const areas: Record<DemoRole, Record<Lang, string> & { items: Item[] }> = {
  employee: {
    fr: "Mon dossier",
    en: "My information",
    items: [
      { fr: "Mes congés", en: "My leave", icon: CalendarDays, href: "/overview?panel=leave" },
      { fr: "Ma formation", en: "My training", icon: GraduationCap, href: "/overview?panel=training" },
      { fr: "Ma rémunération", en: "My compensation", icon: Wallet, href: "/overview?panel=pay" },
    ],
  },
  manager: {
    fr: "Mon équipe",
    en: "Team management",
    items: [
      { fr: "Collaborateurs", en: "Team members", icon: Users, href: "/overview?panel=team" },
      { fr: "Disponibilités", en: "Availability", icon: CalendarRange, href: "/overview?panel=availability" },
      { fr: "Suivi des formations", en: "Training overview", icon: GraduationCap, href: "/overview?panel=courses" },
    ],
  },
  hr_admin: {
    fr: "Organisation",
    en: "Organization",
    items: [
      { fr: "Effectifs", en: "Workforce", icon: PieChart, href: "/overview?panel=workforce" },
      { fr: "Départements", en: "Departments", icon: Building2, href: "/overview?panel=departments" },
      { fr: "Sites", en: "Sites", icon: MapPin, href: "/overview?panel=sites" },
      { fr: "Analyses RH", en: "HR analytics", icon: ChartNoAxesCombined, href: "/overview?panel=analytics" },
    ],
  },
};

const live = (item: Item): item is Item & { href: string } => !!item.href;

export function navigation(role: DemoRole, lang: Lang) {
  const area = areas[role];
  const shared = common.filter(live);
  if (role === "manager") shared.push({ fr: "Mon dossier", en: "My dashboard", icon: UserRound, href: "/personal" });
  return { common: shared, title: area[lang], items: area.items.filter(live) };
}

export function localHref(path: string, lang: Lang) {
  return lang === "en" ? path + (path.includes("?") ? "&" : "?") + "lang=en" : path;
}

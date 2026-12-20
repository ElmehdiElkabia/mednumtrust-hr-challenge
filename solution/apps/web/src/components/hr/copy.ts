import type { Lang } from "@/components/assistant/types";

const fr = {
  title: "Vue d’ensemble RH",
  subtitle: "MedNumTrust · Effectifs et recrutement",
  trend: "Évolution des effectifs",
  months: "mois",
  period: "Période affichée",
  since: "Depuis le",
  employees: "salariés",
  workforce: "Effectif actif",
  onLeave: "En congé",
  sites: "Sites",
  departments: "Départements",
  byDepartment: "Effectifs par département",
  bySite: "Répartition par site",
  compare: "Comparer les sites",
  all: "Voir les",
  largest: "Les cinq plus grands départements par effectif actif.",
  analytics: "Analyses RH",
  turnover: "Taux de rotation",
  departures: "Départs",
  opening: "Effectif au 1ᵉʳ janvier",
  hiring: "Recrutement",
  postings: "Offres ouvertes",
  vacancies: "Postes à pourvoir",
  filled: "Offres pourvues",
  fillTime: "Délai moyen de recrutement",
  days: "jours",
  year: "depuis le 1ᵉʳ janvier",
  noWorkforce: "Aucun salarié actif à cette date",
  noHistory: "Historique des effectifs indisponible",
  noJobs: "Aucune offre enregistrée à cette date",
  unavailable: "Non disponible",
  demo: "Prototype OSIRIS · Données agrégées du défi MedNumTrust",
  method: "Méthode et sources",
  basis:
    "Les effectifs actifs incluent les personnes en congé. Les répartitions par site et par département portent sur cet effectif.",
  historyRule:
    "Chaque point correspond à l’effectif au premier jour du mois. Les arrivées de ce jour sont incluses et les départs de ce jour sont exclus.",
  turnoverRule:
    "Le taux de rotation divise les départs depuis le 1ᵉʳ janvier par l’effectif à cette date. Il n’est pas annualisé.",
  jobsRule:
    "Une offre peut couvrir plusieurs postes. Le délai moyen est calculé entre l’ouverture et la clôture des offres pourvues depuis janvier.",
  source: "Source SIRH MedNumTrust · Salariés, sites, départements et offres d’emploi.",
  close: "Fermer",
  ask: "Demander à OSIRIS",
  share: "de l’effectif actif",
  prompts: {
    workforce: "Comment les effectifs ont-ils évolué depuis janvier ?",
    departments: "Quels départements comptent le plus de salariés actifs ?",
    sites: "Quel est l’effectif actif par site ?",
    analytics: "Quel est le taux de rotation depuis le début de l’année ?",
    recruitment: "Quel est le délai moyen de recrutement depuis janvier ?",
  },
};
const en: typeof fr = {
  title: "HR overview",
  subtitle: "MedNumTrust · Workforce and recruitment",
  trend: "Headcount over time",
  months: "months",
  period: "Displayed period",
  since: "Since",
  employees: "employees",
  workforce: "Active employees",
  onLeave: "On leave",
  sites: "Sites",
  departments: "Departments",
  byDepartment: "Employees by department",
  bySite: "Employees by site",
  compare: "Compare sites",
  all: "View all",
  largest: "The five largest departments by active headcount.",
  analytics: "HR analytics",
  turnover: "Turnover rate",
  departures: "Departures",
  opening: "Headcount on 1 January",
  hiring: "Recruitment",
  postings: "Open postings",
  vacancies: "Open positions",
  filled: "Filled postings",
  fillTime: "Average time to fill",
  days: "days",
  year: "since 1 January",
  noWorkforce: "No active employees on this date",
  noHistory: "No headcount history available",
  noJobs: "No postings recorded by this date",
  unavailable: "Unavailable",
  demo: "OSIRIS prototype · Aggregated MedNumTrust challenge data",
  method: "Method and sources",
  basis: "Active headcount includes employees on leave. Site and department figures cover this population.",
  historyRule:
    "Each point shows headcount on the first day of the month. Hires that day are included and departures that day are excluded.",
  turnoverRule: "Turnover divides departures since 1 January by headcount on that date. The rate is not annualized.",
  jobsRule:
    "A posting may cover several positions. Time to fill averages the days from opening to closing for postings filled since January.",
  source: "MedNumTrust HRIS · Employees, sites, departments and job postings.",
  close: "Close",
  ask: "Ask OSIRIS",
  share: "of active employees",
  prompts: {
    workforce: "How has headcount changed since January?",
    departments: "Which departments have the most active employees?",
    sites: "What is the active headcount by site?",
    analytics: "What is the turnover rate so far this year?",
    recruitment: "What is the average time to fill since January?",
  },
};
export const HR_COPY = { fr, en };
export type Metric = keyof typeof fr.prompts;
export function isMetric(value: unknown): value is Metric {
  return typeof value === "string" && Object.hasOwn(fr.prompts, value);
}
export function dateLabel(date: string, lang: Lang, options: Intl.DateTimeFormatOptions = { dateStyle: "long" }) {
  const text = new Intl.DateTimeFormat(lang === "fr" ? "fr-FR" : "en-GB", { ...options, timeZone: "UTC" }).format(
    new Date(date),
  );
  return lang === "fr" ? text.replace(/^1 /, "1ᵉʳ ") : text;
}
export function number(value: number, lang: Lang) {
  return value.toLocaleString(lang === "fr" ? "fr-FR" : "en-GB", { maximumFractionDigits: 1 });
}
export function percent(value: number, lang: Lang) {
  return number(value, lang) + (lang === "fr" ? " %" : "%");
}

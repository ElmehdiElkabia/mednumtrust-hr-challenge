import type { Metadata } from "next";
import { RegisterScreen } from "@/components/auth/register-screen";
import { parseDomains } from "@/components/auth/validation";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const langOf = async (searchParams: Props["searchParams"]) => ((await searchParams).lang === "en" ? "en" : "fr");

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  return { title: (await langOf(searchParams)) === "en" ? "Request access · OSIRIS" : "Demander un accès · OSIRIS" };
}

/** Access request for existing employees. No request endpoint exists yet; the page says so. */
export default async function RegisterPage({ searchParams }: Props) {
  return <RegisterScreen initialLang={await langOf(searchParams)} domains={parseDomains(process.env.OSIRIS_WORK_EMAIL_DOMAINS)} />;
}

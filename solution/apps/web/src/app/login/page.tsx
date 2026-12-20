import type { Metadata } from "next";
import { LoginScreen } from "@/components/auth/login-screen";
import { parseDomains } from "@/components/auth/validation";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const langOf = async (searchParams: Props["searchParams"]) => ((await searchParams).lang === "en" ? "en" : "fr");

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  return { title: (await langOf(searchParams)) === "en" ? "Sign in · OSIRIS" : "Connexion · OSIRIS" };
}

/**
 * Sign-in. Demo personas come from /api/auth/personas and sign in through
 * /api/auth/demo-login; password sign-in has no backend yet and says so.
 */
export default async function LoginPage({ searchParams }: Props) {
  return <LoginScreen initialLang={await langOf(searchParams)} domains={parseDomains(process.env.OSIRIS_WORK_EMAIL_DOMAINS)} />;
}

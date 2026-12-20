"use client";

import { ArrowRight, Loader2, RotateCw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Lang } from "@/components/assistant/types";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { currentUser, demoLogin, fetchPersonas, type DemoUser, type LoginErrorCode, type PersonasResult } from "./auth-client";
import { authHref, AuthShell, useAuthLang } from "./auth-shell";
import { AUTH_COPY, type AuthCopy, type DemoRole } from "./copy";
import { Field, FormNotice, PasswordField } from "./field";
import { initialsOf, validateEmail, validatePassword, type FieldError } from "./validation";

const ROLE_BADGE: Record<DemoRole, "neutral" | "info" | "violet"> = { employee: "neutral", manager: "info", hr_admin: "violet" };

export function fieldMessage(t: AuthCopy, error: FieldError | null, domains: readonly string[]): string | null {
  if (!error) return null;
  return error.kind === "emailDomain" ? t.errors.emailDomain(domains.map((d) => `@${d}`).join(", ")) : t.errors[error.kind];
}

type PersonasState = { kind: "loading" } | PersonasResult;

function CredentialForm({ t, domains }: { t: AuthCopy; domains: readonly string[] }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [touched, setTouched] = useState({ email: false, password: false });
  const [notice, setNotice] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const emailError = touched.email ? validateEmail(email, domains) : null;
  const passwordError = touched.password ? validatePassword(password) : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched({ email: true, password: true });
    const errors = [validateEmail(email, domains), validatePassword(password)];
    if (errors[0]) return emailRef.current?.focus();
    if (errors[1]) return passwordRef.current?.focus();
    // No password backend exists: say so, and send nothing anywhere.
    setNotice(true);
  };

  return (
    <form noValidate onSubmit={submit} onChange={() => setNotice(false)} className="flex flex-col gap-4" aria-describedby="credentials-pending" aria-labelledby="credentials-title">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="credentials-title" className="text-[15px] font-semibold">{t.credentials}</h2>
          <Badge variant="warning">{t.pending}</Badge>
        </div>
        <p id="credentials-pending" className="mt-1 text-ui text-muted-foreground">{t.passwordPending}</p>
      </div>
      <Field
        ref={emailRef}
        id="login-email"
        label={t.email}
        type="email"
        inputMode="email"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        placeholder={t.emailPlaceholder}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        onBlur={() => email && setTouched((s) => ({ ...s, email: true }))}
        error={fieldMessage(t, emailError, domains)}
      />
      <PasswordField
        ref={passwordRef}
        id="login-password"
        label={t.password}
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={fieldMessage(t, passwordError, domains)}
        showLabel={t.showPassword}
        hideLabel={t.hidePassword}
      />
      <Button type="submit" variant="outline" size="lg" className="w-full">
        {t.signIn}
      </Button>
      <div aria-live="polite" aria-atomic="true" className="empty:-mt-4">
        {notice ? <FormNotice tone="caution">{t.passwordUnavailable}</FormNotice> : null}
      </div>
    </form>
  );
}

function PersonaRow({
  t,
  user,
  busy,
  disabled,
  onPick,
}: {
  t: AuthCopy;
  user: DemoUser;
  busy: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  const name = `${user.first_name} ${user.last_name}`;
  const detail = [user.job_title, user.site].filter(Boolean).join(" · ");
  return (
    <li>
      <button
        type="button"
        onClick={onPick}
        disabled={disabled}
        aria-busy={busy || undefined}
        className={cn(
          "group flex w-full items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5 text-left transition-colors",
          "hover:border-primary/50 hover:bg-accent/50 focus-visible:bg-accent/50 disabled:opacity-55",
          busy && "border-primary/50 bg-accent/50 disabled:opacity-100",
        )}
      >
        <Avatar className="size-10" aria-hidden>
          <AvatarFallback>{initialsOf(user.first_name, user.last_name)}</AvatarFallback>
        </Avatar>
        <span className="min-w-0 flex-1">
          <span className="sr-only">{t.demoSignIn(name, t.roles[user.role])}. </span>
          <span aria-hidden className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-semibold text-foreground wrap-anywhere">{name}</span>
            <Badge variant={ROLE_BADGE[user.role]} className="shrink-0 px-2 py-0.5">
              {t.roles[user.role]}
            </Badge>
          </span>
          {detail ? <span className="mt-0.5 block text-meta text-muted-foreground wrap-anywhere">{detail}</span> : null}
        </span>
        {busy ? (
          <Loader2 aria-hidden className="size-4 shrink-0 animate-spin text-primary" />
        ) : (
          <ArrowRight aria-hidden className="size-[18px] shrink-0 text-primary transition-transform group-hover:translate-x-0.5" />
        )}
      </button>
    </li>
  );
}

function DemoAccess({ t, lang }: { t: AuthCopy; lang: Lang }) {
  const landing = lang === "en" ? "/assistant?lang=en" : "/assistant";
  const [personas, setPersonas] = useState<PersonasState>({ kind: "loading" });
  const [session, setSession] = useState<DemoUser | null>(null);
  const [signingIn, setSigningIn] = useState<string | null>(null);
  const [error, setError] = useState<LoginErrorCode | null>(null);
  const [signedIn, setSignedIn] = useState<DemoUser | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([fetchPersonas(fetch, controller.signal), currentUser(fetch, controller.signal)]).then(([result, user]) => {
      if (controller.signal.aborted) return;
      setPersonas(result);
      setSession(user);
    });
    return () => controller.abort();
  }, [attempt]);

  const retry = useCallback(() => {
    setPersonas({ kind: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  const pick = async (user: DemoUser) => {
    setError(null);
    setSession(null);
    setSigningIn(user.persona);
    const result = await demoLogin(user.persona);
    if (result.kind === "ok") {
      // A blocked cookie cannot start an authenticated workspace.
      const verified = await currentUser();
      if (!verified || verified.persona !== user.persona || verified.employee_id !== user.employee_id || verified.role !== user.role) {
        setSigningIn(null);
        setError("unknown");
        return;
      }
      setSignedIn(verified);
      // Discard prefetched pages and client state from any previous session.
      window.location.replace(landing);
      return;
    }
    setSigningIn(null);
    setError(result.code);
  };

  const loading = personas.kind === "loading";

  return (
    <section aria-labelledby="demo-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="demo-title" className="text-[15px] font-semibold text-foreground">
          {t.demoTitle}
        </h2>
        <Badge variant="success">{t.demoBadge}</Badge>
      </div>


      {session && !signedIn ? (
        <p className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg bg-accent px-3 py-2 text-meta text-accent-foreground">
          <span>{t.sessionActive(`${session.first_name} ${session.last_name}`, t.roles[session.role])}</span>
          <Link href={landing} prefetch={false} className="inline-flex items-center gap-1 font-semibold underline-offset-4 hover:underline">
            {t.continue}
            <ArrowRight aria-hidden className="size-3.5" />
          </Link>
        </p>
      ) : null}

      <div className="mt-3" aria-busy={loading || undefined}>
        {personas.kind === "loading" ? (
          <>
            <p className="sr-only" role="status">
              {t.demoLoading}
            </p>
            <div className="flex flex-col gap-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-[64px] rounded-xl" />
              ))}
            </div>
          </>
        ) : personas.kind === "ok" && personas.personas.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {personas.personas.map((user) => (
              <PersonaRow
                key={user.persona}
                t={t}
                user={user}
                busy={signingIn === user.persona}
                disabled={signingIn !== null || signedIn !== null}
                onPick={() => void pick(user)}
              />
            ))}
          </ul>
        ) : (
          <div className="rounded-xl border border-dashed border-border px-4 py-5 text-center" role={personas.kind === "unavailable" ? "alert" : "status"}>
            <p className="text-ui font-semibold text-foreground">
              {personas.kind === "disabled" ? t.demoDisabledTitle : personas.kind === "unavailable" ? t.demoErrorTitle : t.demoEmptyTitle}
            </p>
            <p className="mx-auto mt-1 max-w-[34ch] text-meta text-muted-foreground">
              {personas.kind === "disabled" ? t.demoDisabledBody : personas.kind === "unavailable" ? t.demoErrorBody : t.demoEmptyBody}
            </p>
            {personas.kind !== "disabled" ? (
              <Button size="sm" className="mt-3" onClick={retry}>
                <RotateCw aria-hidden />
                {t.retry}
              </Button>
            ) : null}
          </div>
        )}
      </div>

      <div aria-live="polite" aria-atomic="true" className="empty:hidden">
        {signingIn && !signedIn && <span className="sr-only">{t.demoSigningIn}</span>}
        {signedIn ? (
          <div className="mt-3">
            <FormNotice tone="success">{t.demoSuccess(`${signedIn.first_name} ${signedIn.last_name}`)}</FormNotice>
          </div>
        ) : error ? (
          <div className="mt-3">
            <FormNotice tone="error">{t.loginErrors[error]}</FormNotice>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function LoginScreen({ initialLang, domains }: { initialLang: Lang; domains: string[] }) {
  const [lang, setLang] = useAuthLang(initialLang);
  const t = AUTH_COPY[lang];
  return (
    <AuthShell t={t} lang={lang} onLang={setLang}>
      <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.035em] text-foreground sm:text-[34px]">{t.loginTitle}</h1>
      <p className="mt-2 text-[15px] text-muted-foreground">{t.loginLead}</p>

      <div className="mt-6 sm:mt-7">
        <DemoAccess t={t} lang={lang} />
      </div>

      <div className="mt-6 border-t border-border pt-5">
        <CredentialForm t={t} domains={domains} />
      </div>
      <p className="mt-5 text-center text-ui text-muted-foreground">
        {t.noAccount}{" "}
        <Link href={authHref("/register", lang)} className="font-semibold text-primary underline-offset-4 hover:underline">
          {t.requestAccess}
        </Link>
      </p>
    </AuthShell>
  );
}

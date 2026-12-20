"use client";

import { DatabaseZap, IdCard, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import type { Lang } from "@/components/assistant/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { authHref, AuthShell, useAuthLang } from "./auth-shell";
import { AUTH_COPY } from "./copy";
import { Field, FormNotice } from "./field";
import { fieldMessage } from "./login-screen";
import { normalizeEmployeeCode, validateEmail, validateEmployeeCode, validateName } from "./validation";

type Key = "firstName" | "lastName" | "email" | "code";
const KEYS: Key[] = ["firstName", "lastName", "email", "code"];
const RULE_ICONS = [ShieldCheck, IdCard, DatabaseZap];

/**
 * Access request for existing employees. There is no role choice, and no
 * request endpoint yet: the form validates locally and then says plainly that
 * nothing was sent.
 */
export function RegisterScreen({ initialLang, domains }: { initialLang: Lang; domains: string[] }) {
  const [lang, setLang] = useAuthLang(initialLang);
  const t = AUTH_COPY[lang];
  const [values, setValues] = useState<Record<Key, string>>({ firstName: "", lastName: "", email: "", code: "" });
  const [touched, setTouched] = useState<Record<Key, boolean>>({ firstName: false, lastName: false, email: false, code: false });
  const [notice, setNotice] = useState(false);
  const firstNameRef = useRef<HTMLInputElement>(null);
  const lastNameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  const check = (key: Key, v: Record<Key, string> = values) =>
    key === "email" ? validateEmail(v.email, domains) : key === "code" ? validateEmployeeCode(v.code) : validateName(v[key]);
  const errorOf = (key: Key) => (touched[key] ? fieldMessage(t, check(key), domains) : null);

  const bind = (key: Key) => ({
    value: values[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [key]: e.target.value })),
    // Check a field once it has content, so an untouched form stays quiet.
    onBlur: () => {
      if (key === "code") setValues((v) => ({ ...v, code: normalizeEmployeeCode(v.code) }));
      if (values[key].trim()) setTouched((s) => ({ ...s, [key]: true }));
    },
    error: errorOf(key),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const normalized = { ...values, code: normalizeEmployeeCode(values.code) };
    setValues(normalized);
    setTouched({ firstName: true, lastName: true, email: true, code: true });
    const firstInvalid = KEYS.find((k) => check(k, normalized));
    if (firstInvalid) {
      const field = { firstName: firstNameRef, lastName: lastNameRef, email: emailRef, code: codeRef }[firstInvalid];
      return field.current?.focus();
    }
    // No access-request endpoint exists: nothing is sent or stored.
    setNotice(true);
  };

  return (
    <AuthShell t={t} lang={lang} onLang={setLang}>
      <h1 className="text-[28px] leading-tight font-semibold tracking-[-0.035em] text-foreground sm:text-[34px]">{t.registerTitle}</h1>
      <p className="mt-2 text-[15px] text-muted-foreground">{t.registerLead}</p>

      <form noValidate onSubmit={submit} onChange={() => setNotice(false)} className="mt-5 flex flex-col gap-4" aria-describedby="request-pending">
        <p id="request-pending" className="flex items-start gap-2.5 text-ui text-muted-foreground">
          <Badge variant="warning" className="shrink-0">{t.pending}</Badge>
          <span>{t.requestPending}</span>
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field ref={firstNameRef} id="request-first-name" label={t.firstName} autoComplete="given-name" maxLength={120} {...bind("firstName")} />
          <Field ref={lastNameRef} id="request-last-name" label={t.lastName} autoComplete="family-name" maxLength={120} {...bind("lastName")} />
        </div>
        <Field
          ref={emailRef}
          id="request-email"
          label={t.email}
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={t.emailPlaceholder}
          {...bind("email")}
        />
        <Field
          ref={codeRef}
          id="request-code"
          label={t.employeeCode}
          hint={t.employeeCodeHint}
          placeholder="MNT-0000"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={12}
          className="font-mono tracking-wide"
          {...bind("code")}
        />
        <Button type="submit" variant="primary" size="lg" className="mt-1 w-full">
          {t.submitRequest}
        </Button>
        <div aria-live="polite" aria-atomic="true" className="empty:-mt-4">
          {notice ? <FormNotice tone="caution">{t.requestUnavailable}</FormNotice> : null}
        </div>
      </form>

      <section aria-labelledby="rules-title" className="mt-6 rounded-2xl border border-border bg-background p-4 sm:p-5">
        <h2 id="rules-title" className="text-[15px] font-semibold text-foreground">
          {t.rulesTitle}
        </h2>
        <ul className="mt-3 flex flex-col gap-3">
          {t.rules.map((rule, i) => {
            const Icon = RULE_ICONS[i] ?? ShieldCheck;
            return (
              <li key={i} className="flex gap-3 text-ui leading-snug text-n-7">
                <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-md bg-accent text-accent-foreground">
                  <Icon className="size-4" />
                </span>
                <span className="pt-1">{rule}</span>
              </li>
            );
          })}
        </ul>
      </section>

      <p className="mt-6 text-center text-ui text-muted-foreground">
        {t.haveAccount}{" "}
        <Link href={authHref("/login", lang)} className="font-semibold text-primary underline-offset-4 hover:underline">
          {t.backToLogin}
        </Link>
      </p>
    </AuthShell>
  );
}

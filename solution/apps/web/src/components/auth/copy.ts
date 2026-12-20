import type { Lang } from "@/components/assistant/types";

export type DemoRole = "employee" | "manager" | "hr_admin";

/* French typography: narrow no-break space before "?", no-break space before ":". */
const fr = {
  brandMessage: "Chaque réponse RH, reliée à sa source.",
  brandBody: "Politiques, congés, rémunération\u00A0: OSIRIS répond dans le périmètre de votre profil et montre le document ou la donnée qui fonde chaque réponse.",
  brandFootnote: "Prototype · données fictives du défi MedNumTrust",
  orbitLabel: "Carte des sources\u00A0: documents RH et données du SIRH reliés à une réponse.",

  languageLabel: "Langue",
  languages: { fr: "Français", en: "English" },
  themeLabel: "Apparence",
  themes: { light: "Clair", dark: "Sombre", system: "Système" },
  themeMenu: (current: string) => `Apparence\u00A0: ${current}`,

  // Login
  loginTitle: "Bienvenue sur OSIRIS",
  loginLead: "Choisissez un profil pour explorer votre espace RH.",
  pending: "Aperçu",
  passwordPending: "Connexion indisponible. Utilisez des données fictives pour tester les champs.",
  email: "E-mail professionnel",
  emailPlaceholder: "prenom.nom@mednumtrust.com",
  password: "Mot de passe",
  showPassword: "Afficher le mot de passe",
  hidePassword: "Masquer le mot de passe",
  signIn: "Vérifier les champs",
  passwordUnavailable: "Champs valides. Aucune donnée envoyée. Choisissez un profil de démonstration pour vous connecter.",
  noAccount: "Pas encore de compte ?",
  requestAccess: "Demander un accès",

  demoTitle: "Accès de démonstration",
  demoBadge: "Données fictives",
  credentials: "Connexion par mot de passe",
  demoLoading: "Chargement des profils vérifiés…",
  demoSignIn: (name: string, role: string) => `Se connecter en tant que ${name}, ${role}`,
  demoSigningIn: "Connexion…",
  demoSuccess: (name: string) => `Connecté en tant que ${name}. Ouverture de l'assistant…`,
  demoDisabledTitle: "Accès de démonstration désactivé",
  demoDisabledBody: "Cet environnement n'active pas le mode démonstration.",
  demoEmptyTitle: "Aucun profil disponible",
  demoEmptyBody: "Les profils de démonstration n'ont pas pu être vérifiés dans le SIRH.",
  demoErrorTitle: "Profils indisponibles",
  demoErrorBody: "Le service n'a pas répondu. Réessayez dans un instant.",
  retry: "Réessayer",
  sessionActive: (name: string, role: string) => `Session ouverte : ${name}, ${role}`,
  continue: "Continuer",
  loginErrors: {
    forbidden_identity: "Ce profil n'est plus autorisé à se connecter.",
    invalid_persona: "Ce profil de démonstration n'existe plus. Rechargez la page.",
    cross_site_request: "Requête refusée par la protection du navigateur. Rechargez la page.",
    database_unavailable: "Le service est momentanément indisponible. Réessayez.",
    not_found: "L'accès de démonstration est désactivé sur cet environnement.",
    unknown: "La connexion a échoué. Réessayez.",
  },
  roles: { employee: "Employé", manager: "Manager", hr_admin: "Administrateur RH" } satisfies Record<DemoRole, string>,

  // Register
  registerTitle: "Demander un accès",
  registerLead: "Cet accès est réservé aux salariés de MedNumTrust.",
  requestPending: "L’envoi aux RH est indisponible. Vous pouvez vérifier le format des champs avec des données fictives.",
  firstName: "Prénom",
  lastName: "Nom",
  employeeCode: "Code salarié",
  employeeCodeHint: "Format MNT- suivi de 4 chiffres, par exemple MNT-0042.",
  submitRequest: "Vérifier ma demande",
  requestUnavailable: "Format valide. La demande n’a été ni transmise aux RH ni enregistrée.",
  rulesTitle: "Conditions d’accès",
  rules: [
    "Votre rôle est attribué par les RH d'après l'annuaire. Il ne se choisit pas ici.",
    "Les RH vérifient votre identité avant l’activation du compte.",
    "Votre fiche salarié doit déjà exister dans le SIRH.",
  ],
  haveAccount: "Déjà un compte ?",
  backToLogin: "Se connecter",

  errors: {
    required: "Champ obligatoire.",
    emailFormat: "Saisissez une adresse e-mail complète, par exemple prenom.nom@mednumtrust.com.",
    emailDomain: (domains: string) => `Utilisez votre adresse professionnelle (${domains}).`,
    nameLength: "80 caractères au maximum.",
    codeFormat: "Le code salarié suit le format MNT-0000.",
  },
};

type Copy = typeof fr;

const en: Copy = {
  brandMessage: "Every HR answer, linked to its source.",
  brandBody: "Policies, leave, pay: OSIRIS answers within the scope of your profile and shows the document or record behind every answer.",
  brandFootnote: "Prototype · fictitious MedNumTrust challenge data",
  orbitLabel: "Source map: HR documents and HRIS records linked to an answer.",

  languageLabel: "Language",
  languages: { fr: "Français", en: "English" },
  themeLabel: "Appearance",
  themes: { light: "Light", dark: "Dark", system: "System" },
  themeMenu: (current) => `Appearance: ${current}`,

  loginTitle: "Welcome to OSIRIS",
  loginLead: "Choose a profile to explore your HR workspace.",
  pending: "Preview",
  passwordPending: "Sign-in is unavailable. Use sample details to try the fields.",
  email: "Work email",
  emailPlaceholder: "firstname.lastname@mednumtrust.com",
  password: "Password",
  showPassword: "Show password",
  hidePassword: "Hide password",
  signIn: "Check fields",
  passwordUnavailable: "The fields look valid. Nothing was sent. Choose a demo profile to sign in.",
  noAccount: "No account yet?",
  requestAccess: "Request access",

  demoTitle: "Demo access",
  demoBadge: "Sample data",
  credentials: "Password sign-in",
  demoLoading: "Loading verified profiles…",
  demoSignIn: (name, role) => `Sign in as ${name}, ${role}`,
  demoSigningIn: "Signing in…",
  demoSuccess: (name) => `Signed in as ${name}. Opening the assistant…`,
  demoDisabledTitle: "Demo access is off",
  demoDisabledBody: "This environment does not enable demo mode.",
  demoEmptyTitle: "No profile available",
  demoEmptyBody: "The demo profiles could not be verified in the HRIS.",
  demoErrorTitle: "Profiles unavailable",
  demoErrorBody: "The service did not respond. Try again in a moment.",
  retry: "Try again",
  sessionActive: (name, role) => `Signed in: ${name}, ${role}`,
  continue: "Continue",
  loginErrors: {
    forbidden_identity: "This profile is no longer allowed to sign in.",
    invalid_persona: "This demo profile no longer exists. Reload the page.",
    cross_site_request: "The browser protection refused the request. Reload the page.",
    database_unavailable: "The service is temporarily unavailable. Try again.",
    not_found: "Demo access is turned off in this environment.",
    unknown: "Sign-in failed. Try again.",
  },
  roles: { employee: "Employee", manager: "Manager", hr_admin: "HR administrator" },

  registerTitle: "Request access",
  registerLead: "Access is limited to MedNumTrust employees.",
  requestPending: "Requests to HR are unavailable. You can check the fields with sample details.",
  firstName: "First name",
  lastName: "Last name",
  employeeCode: "Employee code",
  employeeCodeHint: "MNT- followed by 4 digits, for example MNT-0042.",
  submitRequest: "Check my request",
  requestUnavailable: "The format looks valid. No data was sent to HR or saved.",
  rulesTitle: "Access requirements",
  rules: [
    "HR assigns your role from the directory. It cannot be chosen here.",
    "HR verifies your identity before activating your account.",
    "You need an existing employee record in the HR system.",
  ],
  haveAccount: "Already have an account?",
  backToLogin: "Sign in",

  errors: {
    required: "Required.",
    emailFormat: "Enter a full email address, for example firstname.lastname@mednumtrust.com.",
    emailDomain: (domains) => `Use your work address (${domains}).`,
    nameLength: "80 characters at most.",
    codeFormat: "Employee codes look like MNT-0000.",
  },
};

export const AUTH_COPY: Record<Lang, Copy> = { fr, en };
export type { Copy as AuthCopy };

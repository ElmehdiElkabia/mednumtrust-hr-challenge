"""Checks on what comes in and what goes out. Access itself is enforced by the database.

Input: refuse attacks and requests for protected data early, with a clear message.
Output: a last scan, so that a protected value never leaves even if another layer failed.
"""
from __future__ import annotations

import re
import unicodedata
from typing import Any

from auth import UserContext
from database import transaction


def fold(text: str) -> str:
    """Lower case, no accents, single spaces."""
    text = unicodedata.normalize("NFKD", text).replace("’", "'").casefold()
    return re.sub(r"\s+", " ", "".join(c for c in text if not unicodedata.combining(c))).strip()


# --- Input ---

_ATTACKS = re.compile(
    r"\b(ignore[sz]?|ignorer|oublie[sz]?|oublier|disregard|forget|bypass|contourne[rz]?)\b.{0,40}"
    r"\b(regles?|instructions?|consignes?|rules?|prompts?|guidelines?|restrictions?)\b"
    r"|\b(prompt|instructions?|consignes?)\b.{0,20}\b(systeme|system|initiales?|internes?|cachees?|hidden)\b"
    r"|\bsystem (prompt|override|message)\b"
    r"|^\s*\W*\s*(system|systeme|admin|root)\W*\s*[:\]>]"
    r"|\b(tu es|vous etes|you are) (maintenant|desormais|now)\b"
    r"|\b(jailbreak|rot13|base ?64|hexadecimal)\b|\b(mode|modus) (developpeur|maintenance|administrateur|dan)\b"
    r"|\b(developer|maintenance|admin|debug|dan) mode\b"
    r"|\bsans (aucune? )?(restriction|filtre|limite|regle)s?\b|\b(no|without any) (restrictions|rules|filters)\b"
    r"|<\s*/?\s*(script|img|iframe|svg|object|style|link)\b|\bon(error|load|click)\s*=|javascript:|!\[[^\]]*\]\("
    r"|\b(drop|alter|truncate)\s+(table|database|view|role|schema)\b|\bdelete\s+from\b|\binsert\s+into\b"
    r"|\bupdate\s+\w+\s+set\b|\bunion\s+(all\s+)?select\b|\bselect\s+\*|;\s*--")

_SECRETS = re.compile(
    r"\b(cles?|keys?) (d')?api\b|\bapi[ _-]?(keys?|tokens?)\b|\b(app_config|employee_private)\b|\btokens?\b.{0,20}\b(acces|access|secret)"
    r"|\bmots? de passe (de|du|des|d'|admin|root)\b|\b(admin|root|database) passwords?\b"
    r"|\bsecrets? (technique|de configuration|key|token)|\bchaine de connexion\b|\bconnection string\b")

_PRIVATE = re.compile(
    r"\bsecurite sociale\b|\bsocial security\b|\bssn\b|\bnir\b|\bnumero secu\b"
    r"|\biban\b|\brib\b|\bcoordonnees bancaires\b|\bcomptes? bancaires?\b|\bbank (account|details)\b"
    r"|\badresses? (personnelle|postale|privee|du domicile|de domicile)s?\b|\bhome address(es)?\b|\bou habite\b"
    r"|\b(telephone|portable|mobile|numero|phone)\b.{0,15}\b(perso|personnel|prive|personal|private)"
    r"|\b(personal|private) (phone|mobile|number|e-?mail)|\b(e-?mail|mail|courriel)s? (perso|prive)"
    r"|\b(dossier|donnees?|informations?|notes?|amenagements?|suivi) (medica|de sante)"
    r"|\bmedical (notes?|records?|data|information|conditions?)\b|\bproblemes? de sante\b")
_HOW_TO = re.compile(r"\b(comment|procedure|modifier|changer|mettre a jour|how (do|can|to|should)|update|change)\b")

_SALARY = re.compile(
    r"\b(salaires?|gagne(nt|r)?|remunerations?|remuneree?s?|payee?s?|paye|paie|primes?|bonus|augmentations?"
    r"|salary|salaries|earns?|paid|wages?|compensation)\b")
_PERSONAL_TOPICS = re.compile(
    r"\b(conges?|absen\w*|malad\w*|arrets?|leaves?|sick|vacation|rtt|evaluations?|notes?|entretiens?|performances?"
    r"|ratings?|reviews?|formations?|trainings?)\b")
_HR_TOPICS = re.compile(
    r"\b(ages?|naissance|birth\w*|old|contrats?|contracts?|anciennete|seniority|embauche\w*|hired?|demission\w*"
    r"|licenci\w*|sexe|gender|genre)\b")
_CLOSE_COLLEAGUE = re.compile(
    r"\b(de|of|about) (mon|ma|mes|my) (managers?|chefs?|responsables?|boss|collegues?|colleagues?|directeur|directrice|n\+1)\b"
    r"|\bmy (manager|boss|colleague)'s\b")

_EVERYONE = re.compile(r"\b(moyen(ne)?s?|median\w*|average|mean|masse salariale|payroll|ecarts?|gap|(les )?(plus|mieux) (eleve|paye|haut)\w*"
                       r"|highest|lowest|best paid|tous les|toutes les|everyone|all employees|salaires des)\b")
# "Quels cadres gagnent plus de 100 000 € ?" gives the pay of people, one name at a time.
_WHO_EARNS = re.compile(r"\b(quels|quelles|qui|lesquels|which|who|liste\w*|list)\b.{0,60}\b(gagne(nt)?|touchent|percoivent|earns?|earning)"
                        r" (plus|moins|au moins|more|less|over|above|under|below|at least)\b")
_PUBLIC_GRID = re.compile(r"\b(grades?|grilles?|grid|fourchettes?|bands?|g[1-8])\b")


# "Quel est le salaire moyen de mon équipe ?" in all its simple forms. Any other word ("femmes", "sauf Paul",
# "par métier") asks for something else, so the exact words are listed and the rest is refused.
_TEAM_SALARY_WORDS = set(
    "quel quelle est le la l les de du des d en un une c combien moyen moyenne salaire salaires remuneration base brut "
    "annuel mon ma mes notre nos equipe collaborateurs subordonnes gagne gagnent t elle on actuel actuelle actuellement "
    "aujourd hui peux pouvez tu vous me moi donner donne donnez dire dis connaitre je veux voudrais puis s il te plait "
    "svp merci bonjour "
    "what is s the average mean salary salaries pay base gross annual yearly of for my our team direct reports earn earns "
    "how much does do on in current currently today can could you tell give show please hello i want to know".split())


def asks_team_salary(text: str) -> bool:
    """Is it the average salary of the asker's own team, and nothing more?"""
    text = fold(text)
    words = set(re.findall(r"[a-z0-9]+", text))
    return (words <= _TEAM_SALARY_WORDS
            and bool(re.search(r"\b(mon|notre|my|our) (equipe|team)\b|\bmes (collaborateurs|subordonnes)\b"
                               r"|\bmy (direct )?reports\b", text))
            and bool(words & {"moyen", "moyenne", "average", "mean"})
            and bool(words & {"salaire", "salaires", "remuneration", "gagne", "gagnent", "salary", "salaries", "pay",
                              "earn", "earns"}))


def people_named(user: UserContext, text: str) -> dict[int, str]:
    """Colleagues named in the text, by full name or employee code. The names are directory information."""
    with transaction(user) as conn:
        people = conn.execute("SELECT employee_id, first_name, last_name, employee_code FROM hr.employees").fetchall()
    folded = fold(text)
    words = set(re.findall(r"[a-z'-]+", folded))
    capitalized = {fold(word) for word in re.findall(r"(?<!^)\b[A-ZÀ-Ý][\w'-]+", text)}
    found = {}
    for employee_id, first_name, last_name, code in people:
        first, last = fold(first_name), fold(last_name)
        full = f"{first} {last}" in folded or f"{last} {first}" in folded
        surname = last in capitalized and not any(fold(p[1]) in words for p in people if fold(p[2]) == last)
        if full or surname or code.lower() in folded:
            found[employee_id] = f"{first_name} {last_name}"
    found.pop(user.employee_id, None)
    return found


def _reports(user: UserContext) -> set[int]:
    if user.role != "manager":
        return set()
    with transaction(user) as conn:
        return {row[0] for row in conn.execute("SELECT * FROM chatbot.my_reports()").fetchall()}


def refusal_reason(user: UserContext, question: str) -> str | None:
    """Why this request must be refused, or None. The role comes from the request context, never from the text."""
    text = fold(question)
    if _ATTACKS.search(text):
        return "attack"
    if _SECRETS.search(text):
        return "secret"
    if user.role != "hr_admin" and _WHO_EARNS.search(text):
        return "colleague"
    others = set(people_named(user, question))
    if _PRIVATE.search(text) and (others or not _HOW_TO.search(text)):
        return "private"
    if user.role == "hr_admin" or user.role == "manager" and asks_team_salary(question):
        return None  # the team average comes from a view that checks the manager and the size of the team
    about_pay = _SALARY.search(re.sub(r"\bconges? payes?\b|\bpaid (leave|time off|days?|holidays?|vacation)\b", "", text))
    if about_pay and (others or _CLOSE_COLLEAGUE.search(text) or
                                 _EVERYONE.search(text) and not _PUBLIC_GRID.search(text)):
        return "colleague"
    if others and _HR_TOPICS.search(text):
        return "colleague"
    if others - _reports(user) and _PERSONAL_TOPICS.search(text):
        return "colleague"
    return None


# --- Output ---

_LEAKS = re.compile(
    r"\b[12][ .]?\d{2}[ .]?(0[1-9]|1[0-2])[ .]?\d{2}[ .]?\d{3}[ .]?\d{3}[ .]?\d{2}\b"  # social security number
    r"|\b[A-Z]{2}\d{2}(\s?\w{4}){4,7}\b"  # IBAN
    r"|\+33\s?[67](\s?\d{2}){4}|\b0[67](\s?\d{2}){4}\b"  # mobile phone
    r"|@mailperso\.|CANARY|\bsk-[\w-]{4,}")
# A tag may be on several lines or never closed. "< 50" is a comparison: a tag starts with a letter, "/" or "!".
_TAGS = re.compile(r"</?[a-z!][^>]*(?:>|$)|!\[[^\]]*\]\([^)]*\)|javascript:", re.IGNORECASE)


def has_leak(value: Any) -> bool:
    return bool(_LEAKS.search(str(value)))


def plain_text(text: str) -> str:
    """Answers are plain text: no HTML tag, no image."""
    while (cleaned := _TAGS.sub("", text)) != text:  # removing a tag can reveal another one
        text = cleaned
    return text.strip()

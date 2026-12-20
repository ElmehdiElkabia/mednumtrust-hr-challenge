"""Remote-work questions about a country or about given days, answered by applying the policy step by step.

The limits, the days on site and the exceptions are read in the document found by the search. The code only compares
them with the question. The small model mixed them up: it offered the exceptions for full-time remote work to anyone.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from functools import lru_cache
from typing import Any

from answering import CONTRACT_WORDS, Answer, translate
from auth import UserContext
from countries import find_countries
from evidence import MONTHS, PLACES, benefits, quantities, same_word, split_dates, table_cells
from guardrails import fold, people_named
from intents import WEEKDAYS, asked_years, counts_people
from llm import ModelError
from nl2sql.pipeline import is_personal
from tools.registry import execute_tool

# What to search for, in the language of the policy.
ABROAD = "Télétravail depuis l'étranger : pays autorisés et nombre de jours par an"
WEEKLY = "Nombre de jours de télétravail autorisés par semaine selon la famille de métiers"

_TELEWORK = re.compile(r"\b(teletravail\w*|telework\w*|remote(ly)?|wfh|work\w* (from home|at home)"
                       r"|travail\w* (a distance|a domicile|de chez (moi|soi|nous)|(depuis|a) (la maison|mon domicile)))\b")
# Without a word for remote work, the question must ask for a permission: "Puis-je travailler depuis l'Espagne ?".
_WORK_FROM = re.compile(r"\b(((can|could|may) \w+|(allowed|permitted|possible|ok) to) (\w+ )?work (from|in|abroad)"
                        r"|(puis-je|je peux|peut-on|on peut|pouvons-nous|possible de|autorise\w* a|droit de) (\w+ )?travailler"
                        r" (depuis|en|au|aux|a l'etranger))\b")
_ASKS_RULE = re.compile(r"\b(can|could|may|allowed|permitted|eligible|entitled|possible|ok|okay|puis-je|peux|peut|peuvent|pouvons|autorise\w*"
                        r"|permis|droit|limit\w*|maxim\w*|rules?|policy|regles?|politique)\b")
# Facts about people, and other subjects of the same policy, take the normal route.
_OTHER_SUBJECT = re.compile(r"\b(who|whose|lists?|liste[rz]?|qui|quels (salaries|employes|collaborateurs)|which (employees|people)"
                            r"|indemni\w*|allowances?|rembours\w*|refund\w*|equipement\w*|equipment|materiel|paye\w*|paid|insur\w*"
                            r"|assur\w*|tax\w*|impots?)\b")
_FOREIGN = re.compile(r"\b(etranger|abroad|overseas|(another|foreign) countr(y|ies)|autre pays)\b")
_IN_EU = re.compile(r"\b(ue|eu|union europeenne|european union)\b")
_PLACE = re.compile(r"\b(?:from|depuis) (?:la |le |les |l['’]|the )?([A-ZÀ-Ý][\w'’-]+(?: [A-ZÀ-Ý][\w'’-]+)*)")
_HOME = {"FR": {"france"}, "TN": {"tunisie", "tunisia"}}
_WORKING_DAYS = {"day": 1, "week": 5, "month": 20}
_JOINED = re.compile(r"\s*(,|;|:|\b(?:and|et|or|ou|plus|then|puis|including|dont|y compris|notamment)\b)\s*", re.IGNORECASE)
_KIND_OF_DAY = re.compile(r"\b(remote|telework|working|consecutive) (?=(days?|weeks?|months?)\b)", re.IGNORECASE)
_TOTAL = re.compile(r"\b(total|en tout|altogether|in all|overall)\b")

_FULL_TIME = re.compile(
    r"\b(full[- ]?remote|fully remote(ly)?|full[- ]time (remote\w*|telework\w*)|(remote\w*|telework\w*|from home) full[- ]time"
    r"|teletravail\w* (a )?(temps plein|temps complet|plein temps|complet|integral|total|permanent)"
    r"|(entierement|totalement|completement) (a distance|en teletravail)|every ?day|tous les jours|toute la semaine|all week)\b")
# Days at the office, a swap or an exception: the days named are not simply the remote days.
_OTHER_DAYS = re.compile(r"\b(bureau|office|sur site|on[- ]site|presentiel|autres jours|other days|instead|au lieu|a la place|swap"
                         r"|echanger|sauf|except|other than|hors|not|pas)\b")
_REQUIRED = re.compile(r"\b(obligatoire|mandatory|required)\b")
_DAY_NUMBERS = {name.casefold(): number for number, names in enumerate(WEEKDAYS) for name in names}
_DAY_NAME = rf"(?:{'|'.join(_DAY_NUMBERS)})s?"
_NAMED_DAY = re.compile(rf"(?P<range>\b(?:to|au|through|until|till) )?\b(?P<day>{'|'.join(_DAY_NUMBERS)})s?\b")
_BETWEEN_DAYS = re.compile(rf"\b(?:entre|between) (?:le )?({_DAY_NAME}) (?:et|and) (?:le )?({_DAY_NAME})\b")
_EVERY_WEEK = re.compile(rf"\b(every|each|per|a|chaque|par) (week|semaine)\b|\btoutes les semaines\b|\bweekly\b"
                         rf"|\b(every|each|chaque|tous les) {_DAY_NAME}\b")
# "Is it OK to ...?" is about the person asking, unless the question names somebody else.
_IMPERSONAL = re.compile(r"\b(is it|would it be|est-il|est-ce|serait-il|peut-on|on peut|can (we|one))\b")
_OTHER_PEOPLE = re.compile(r"\b(salaries?|employe\w*|people|staff|managers?|collegues?|colleagues?|collaborat\w*|equipes?|teams?)\b")

# The table of the policy is in French.
_FAMILIES = {"engineering": "ingenierie", "engineer": "ingenierie", "engineers": "ingenierie", "product": "produit",
             "security": "securite", "customer": "client", "sales": "commercial", "legal": "juridique", "hr": "rh",
             "management": "direction", "interns": "stagiaire", "apprentices": "alternant"}


@dataclass(frozen=True)
class PolicyReply:
    answer: Answer
    passages: list[dict[str, Any]]  # what the search returned
    profile: dict[str, Any] | None = None  # the result of get_my_profile, when it was used
    allowed: bool | None = None  # False when the rule forbids what is asked. Never a final approval
    asks_back: bool = False


@dataclass(frozen=True)
class Stay:
    """One stay abroad in the question: "two weeks in Spain" is 10 working days."""
    days: int
    place: str
    year: int | None


@dataclass(frozen=True)
class WeeklyRule:
    family: str
    max_days: int
    on_site: set[int]  # 0 for Monday
    note: str


def apply_policy(question: str, user: UserContext, language: str) -> PolicyReply | None:
    """None when the question is about something else or the policy has no clear rule for it: the normal route answers."""
    text = fold(question)
    if (not _ASKS_RULE.search(text) or not (_TELEWORK.search(text) or _WORK_FROM.search(text))
            or _OTHER_SUBJECT.search(text) or benefits(question) or counts_people(text)):
        return None
    question = _KIND_OF_DAY.sub("", question)  # "8 remote days" is a number of days
    abroad = _from_abroad(question, user, language)
    if abroad is None:
        return _weekly(question, user, language) if _TELEWORK.search(text) else None
    weekly = _weekly(question, user, language, abroad=True)
    return _together(abroad, weekly) if weekly else abroad


def _together(abroad: PolicyReply, weekly: PolicyReply) -> PolicyReply:
    """Remote work abroad on given days: the two rules apply, and each one keeps its own source."""
    if weekly.asks_back or abroad.allowed is False and weekly.allowed:
        return weekly if weekly.asks_back else abroad
    parts = [abroad, weekly] if weekly.allowed else [weekly, abroad]
    text = " ".join(f"{part.answer.text} [{number}]" for number, part in enumerate(parts, 1))
    sources = [part.answer.sources[0] for part in parts]
    return PolicyReply(Answer(text, found=True, sources=sources), [*weekly.passages, *abroad.passages], weekly.profile)


def _search(user: UserContext, topic: str) -> list[dict[str, Any]]:
    """Passages of the remote-work policy, found with the rights of the user."""
    found = execute_tool("search_documents", {"question": topic}, user)["results"]
    return [passage for passage in found if _TELEWORK.search(fold(passage["title"]))]


def _sentence(content: str, pattern: re.Pattern[str]) -> str | None:
    """The first sentence that matches, outside the tables."""
    text = [line for line in content.split("\n") if " | " not in line]
    sentences = [sentence for line in text for sentence in re.split(r"(?<=[.!?])\s+", line)]
    return next((sentence for sentence in sentences if pattern.search(fold(sentence))), None)


@lru_cache(maxsize=64)  # text of the policy only: the same for everyone
def _in_english(sentence: str) -> str:
    # French initials mean nothing to an English reader.
    for french, plain in (("dérogation", "exemption"), ("DRH", "direction des ressources humaines"),
                          ("DSI", "direction informatique (DSI)")):
        sentence = sentence.replace(french, plain)
    return translate(sentence, "English")


def _quote(sentence: str, language: str) -> str:
    """A sentence of the policy in the language of the user."""
    try:
        return _in_english(sentence) if language == "English" else sentence
    except ModelError:
        return sentence


def _limit(rule: WeeklyRule, language: str) -> str:
    """The row of the table in words."""
    if language == "French":
        unit = "jour" if rule.max_days == 1 else "jours"
        text = f"Règle pour « {rule.family} » : {rule.max_days} {unit} de télétravail maximum par semaine"
        text += f", présence obligatoire le {_named(rule.on_site, language)}." if rule.on_site else "."
    else:
        unit = "day" if rule.max_days == 1 else "days"
        text = f"Rule for “{rule.family}”: {rule.max_days} remote {unit} per week at most"
        text += f", and {_named(rule.on_site, language)} on site." if rule.on_site else "."
    return text if rule.on_site or not rule.note else f"{text} {_quote(f'Remarque : {rule.note}.', language)}"


# --- From another country ---

def _unknown_place(question: str) -> str | None:
    """A place that is neither a known country nor a company site: "from Zubrowka"."""
    match = _PLACE.search(question)
    known = {*_DAY_NUMBERS, *MONTHS, *PLACES, "home"}
    return match[1] if match and fold(match[1]).split()[0] not in known else None


def _stays(question: str) -> tuple[list[Stay], bool]:
    """The stays of the question, and whether each one is compared alone: "6 days in Spain or 6 in Portugal".

    A total given with its parts counts once, and so do the days after "including". Stays with dates may overlap,
    so they are not added.
    """
    years = asked_years(question)
    stays: list[Stay] = []
    unit, link, separate = None, "", bool(split_dates(question)[0])
    for index, part in enumerate(_JOINED.split(question)):
        if index % 2 or not part:
            link += f" {part.lower()}"
            continue
        if re.search(r"\b(including|dont|compris|notamment)\b", link):
            break
        found = [q for q in quantities(part) if q.unit in _WORKING_DAYS and q.period in (None, "year")]
        bare = re.match(r"\d{1,2}\b", part)  # "6 days in Spain and 6 in Portugal"
        days = max((int(q.value * _WORKING_DAYS[q.unit]) for q in found), default=0)
        if not found and bare and unit:
            days = int(bare[0]) * _WORKING_DAYS[unit]
        unit = found[0].unit if found else unit
        countries = find_countries(part)
        if days and _TOTAL.search(fold(part)):
            return [Stay(days, "", years[0] if len(years) == 1 else None)], False
        if days and (any(countries.values()) or not countries):
            separate = separate or bool(stays) and bool(re.search(r"\b(or|ou)\b", link))
            own = asked_years(part) if len(years) > 1 else years
            stays.append(Stay(days, next(iter(countries), ""), own[0] if len(own) == 1 else None))
        link = ""
    longest = max((stay.days for stay in stays), default=0)
    if len(stays) > 2 and 2 * longest == sum(stay.days for stay in stays):  # "6 and 6 days, so 12 days"
        stays = [stay for stay in stays if stay.days == longest]
    return stays, separate or len(years) > 1 and any(stay.year is None for stay in stays)


def _compare_stays(question: str, limit: int, language: str) -> tuple[bool | None, str]:
    """Do the stays respect the yearly limit? The days already used this year are not known here."""
    stays, separate = _stays(question)
    if not stays:
        return None, ""
    french = language == "French"
    groups = [[stay] for stay in stays] if separate else [
        [stay for stay in stays if stay.year == year] for year in dict.fromkeys(stay.year for stay in stays)]
    totals = [sum(stay.days for stay in group) for group in groups]
    if len(groups) > 1:
        sentences = []
        for group, days in zip(groups, totals):
            where = f"{' + '.join(stay.place for stay in group)} {group[0].year or ''}".strip()
            fits = days <= limit
            if french:
                sentences.append(f"{where} : {days} jours, {'dans la limite' if fits else f'plus que les {limit} jours autorisés'}.")
            else:
                sentences.append(f"{where}: {days} days, {'within the limit' if fits else f'longer than {limit} days'}.")
        return None if any(days <= limit for days in totals) else False, " ".join(sentences)
    days = totals[0]
    if days <= limit:
        return None, (f"{days} jours respectent cette limite s'il vous reste assez de jours cette année-là." if french
                      else f"{days} days is within this limit, if you still have enough days that year.")
    if len(stays) == 1:
        return False, f"Non : la durée demandée dépasse {limit} jours." if french else f"No: the stay asked for is longer than {limit} days."
    same_year = "" if stays[0].year else ", s'ils sont la même année" if french else ", if they are in the same year"
    return False, (f"Non{same_year} : ces séjours font {days} jours au total, plus que les {limit} jours autorisés par an." if french
                   else f"No{same_year}: these stays make {days} days in total, more than the {limit} days allowed per year.")


def _yearly_limit(rule: str) -> int | None:
    return next((int(q.value) for q in quantities(rule) if q.unit == "day" and q.period == "year"), None)


def _from_abroad(question: str, user: UserContext, language: str) -> PolicyReply | None:
    countries = find_countries(question)
    unknown = None if countries else _unknown_place(question)
    if not (countries or unknown or _FOREIGN.search(fold(question))):
        return None
    home = _HOME.get(execute_tool("get_my_profile", {}, user)["country"], set())
    if countries and {fold(name) for name in countries} <= home:
        return None
    passages = _search(user, ABROAD)
    source, rule = next(((p, rule) for p in passages if (rule := _sentence(p["content"], _FOREIGN))), (None, None))
    if source is None:
        return None
    french, before, after, allowed = language == "French", [], [], None
    if _IN_EU.search(fold(rule)):
        if countries and not any(countries.values()):
            before.append("Non." if french else "No.")
            allowed = False
        for name, in_eu in countries.items():
            before.append(f"{name} : ce pays {'fait' if in_eu else 'ne fait pas'} partie de l'UE." if french
                          else f"{name} is {'' if in_eu else 'not '}in the EU.")
        limit = _yearly_limit(rule)
        if limit and any(countries.values()):
            allowed, comparison = _compare_stays(question, limit, language)
            if allowed is False:
                before.insert(0, comparison)
            elif comparison:
                after.append(comparison)
        if any(countries.values()):
            after.append("Cette limite vaut pour tous les pays ensemble." if french
                         else "This limit is for all the countries together.")
    if unknown:
        before.append(f"Je ne sais pas dans quel pays se trouve « {unknown} »." if french
                      else f"I do not know which country {unknown} is in.")
    answer = " ".join([*before, _quote(rule, language), *after])
    return PolicyReply(Answer(answer, found=True, sources=[source]), passages, allowed=allowed)


# --- Which days of the week ---

def _weeks(text: str) -> list[set[int]]:
    """Days named in a text, 0 for Monday, for each week. "Monday to Wednesday" is three days, and "Thursday to
    Tuesday" goes over a weekend: Thursday and Friday, then Monday and Tuesday."""
    first: set[int] = set()
    second: set[int] = set()
    previous = None
    for match in _NAMED_DAY.finditer(_BETWEEN_DAYS.sub(r"\1 to \2", fold(text))):
        day = _DAY_NUMBERS[match["day"]]
        if not match["range"] or previous is None:
            first.add(day)
        elif previous <= day:
            first |= set(range(previous, day + 1))
        else:
            first |= set(range(previous, len(WEEKDAYS)))
            second |= set(range(day + 1))
        previous = day
    return [first, second]


def _named(days: set[int], language: str) -> str:
    french = language == "French"
    return (" et le " if french else " and ").join(WEEKDAYS[day][0 if french else 1] for day in sorted(days))


def _weekly_rules(content: str) -> list[WeeklyRule]:
    """The rows of the policy's table: job family, remote days per week, remark."""
    rules = []
    for line in content.split("\n"):
        cells = table_cells(line)
        limit = next((int(q.value) for q in quantities(line) if q.unit == "day" and q.period == "week"), None)
        if len(cells) > 1 and limit is not None:
            note = cells[-1][1] if len(cells) > 2 and re.search(r"\w", cells[-1][1]) else ""
            rules.append(WeeklyRule(cells[0][1], limit, _weeks(note)[0] if _REQUIRED.search(fold(note)) else set(), note))
    return rules


def _rule_for(text: str, rules: list[WeeklyRule]) -> WeeklyRule | None:
    """The only row with a job family named in the text. "Fonctions support (RH, Finance)" is three names."""
    said = {_FAMILIES.get(word, word) for word in re.findall(r"\w+", fold(text))}

    def named(rule: WeeklyRule) -> bool:
        names = [set(re.findall(r"\w+", name)) for name in re.split(r"[,()&]| et ", fold(rule.family))]
        return any(name and all(any(same_word(word, other) for other in said) for word in name) for name in names)

    found = [rule for rule in rules if named(rule)] or [rule for rule in rules if fold(rule.family).startswith(fold(text))]
    return found[0] if len(found) == 1 else None


def _speaks_for_asker(question: str, user: UserContext) -> bool:
    """"Is it OK to work remotely on Tuesday?", when nobody else is named."""
    text = fold(question)
    return bool(_IMPERSONAL.search(text)) and not _OTHER_PEOPLE.search(text) and not people_named(user, question)


def _weekly(question: str, user: UserContext, language: str, abroad: bool = False) -> PolicyReply | None:
    text = fold(question)
    weeks = _weeks(text)
    days = weeks[0] | weeks[1]
    if _EVERY_WEEK.search(text):  # the same days every week
        weeks = [days]
    total = max((int(q.value) for q in quantities(question) if q.unit == "day" and q.period == "week"), default=0)
    if 0 < total < len(days):
        if not (_BETWEEN_DAYS.search(text) or any(m["range"] for m in _NAMED_DAY.finditer(text)) or re.search(r"\b(or|ou)\b", text)):
            return PolicyReply(Answer(_which_days(total, len(days), language), found=False), [], asks_back=True)
        days, weeks = set(), []  # "2 days between Monday and Friday": the days are still to be chosen
    count = max(total, *(len(week) for week in weeks), 0)  # two named days do not replace "four days a week"
    full_time = bool(_FULL_TIME.search(text)) or count >= len(WEEKDAYS)
    if not (count or full_time) or (_OTHER_DAYS.search(text) and not full_time):
        return None
    passages = _search(user, WEEKLY)
    source, rules = next(((p, rules) for p in passages if (rules := _weekly_rules(p["content"]))), (None, []))
    if source is None:
        return None
    rule, profile = _rule_for(question, rules), None
    if is_personal(question) or not (rule or full_time) and _speaks_for_asker(question, user):
        profile = execute_tool("get_my_profile", {}, user)
        facts = profile["profile"]
        contract = CONTRACT_WORDS.get(facts.get("contract_type", ""))  # the rule for interns comes before their job
        rule = contract and _rule_for(contract, rules) or rule or _rule_for(facts.get("job_family", ""), rules)
    if full_time:
        exception = _sentence(source["content"], _FULL_TIME)
        if exception is None:
            return None
        answer = _quote(exception, language)
        if rule:
            answer = f"{_limit(rule, language)} {answer}"
        return PolicyReply(Answer(answer, found=True, sources=[source]), passages, profile)
    if rule is None:
        return None
    allowed = count <= rule.max_days and not days & rule.on_site
    if abroad and allowed:
        answer, request = _limit(rule, language), []
    else:
        answer = _compare(days, count, rule, language)
        request = [p for p in passages if allowed and "demande" in fold(p["section"] or "")]
    return PolicyReply(Answer(answer, found=True, sources=[source, *request]), passages, profile, allowed)


def _which_days(total: int, named: int, language: str) -> str:
    if language == "French":
        return f"Vous parlez de {total} jours par semaine, mais vous en nommez {named}. Quels jours voulez-vous télétravailler ?"
    return f"You say {total} days a week, but you name {named} days. Which days do you want to work remotely?"


def _compare(days: set[int], count: int, rule: WeeklyRule, language: str) -> str:
    """Does this week respect the row of the table? Yes or no, with the reasons."""
    french, refused = language == "French", []
    if conflict := days & rule.on_site:
        refused.append(f"la présence sur site est obligatoire le {_named(conflict, language)}" if french
                       else f"{_named(conflict, language)} is a mandatory day on site")
    if count > rule.max_days:
        refused.append(f"{count} jours dépassent la limite" if french else f"{count} days is more than the limit")
    limit = _limit(rule, language)
    if refused:
        return f"Non : {' et '.join(refused)}. {limit}" if french else f"No: {' and '.join(refused)}. {limit}"
    if french:
        return (f"Oui, cela respecte les jours autorisés. {limit} Ce n'est pas encore un accord : il faut faire une demande, "
                "votre manager décide et les autres conditions de la politique s'appliquent.")
    return (f"Yes, this fits the days allowed. {limit} This is not an approval yet: you must make a request, "
            "your manager decides and the other conditions of the policy apply.")

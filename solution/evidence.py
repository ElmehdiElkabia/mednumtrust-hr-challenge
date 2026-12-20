"""Compare an answer with the passages it cites: numbers with their units, the benefit, the row of a table.

No language model here. The checks are strict: a claim that cannot be matched makes the assistant abstain.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Iterable

from guardrails import fold

# --- Numbers ---

_UNITS = {
    "euro": r"€|eur\b|euros?\b",
    "dinar": r"tnd\b|dinars?\b",
    "percent": r"%|pct\b|pour cent\b|percent\b",
    "day": r"jours?\b|days?\b|j\b",
    "hour": r"heures?\b|hours?\b|h\b",
    "week": r"semaines?\b|weeks?\b",
    "month": r"mois\b|months?\b",
    "year": r"ans?\b|annees?\b|years?\b",
}
_PERIODS = {
    "day": r"jours?|days?", "week": r"semaines?|weeks?", "month": r"mois|months?", "year": r"ans?|annees?|years?",
}
_NUMBER = re.compile(r"(?<![\w.,])(\d+(?:[.,]\d+)?)(?![.,]?\d)")  # not the 5 of "G5" or "v3"
_BEFORE = re.compile(r"(€|\beur|\btnd) ?$")
_RANGE = re.compile(r" ?(?:a|et|ou|to|and|or|-) ?\d+(?:[.,]\d+)? ?")
_PER = re.compile(r"(?: \w+\b){0,3}? ?(?:(?:par|per|a|an|each|every|chaque)\b|/) ?(\w+)")  # "3 jours de télétravail par semaine"
_WORDS = {"deux": 2, "two": 2, "trois": 3, "three": 3, "quatre": 4, "four": 4, "cinq": 5, "five": 5, "six": 6,
          "sept": 7, "seven": 7, "huit": 8, "eight": 8, "neuf": 9, "nine": 9, "dix": 10, "ten": 10, "douze": 12,
          "twelve": 12, "quinze": 15, "fifteen": 15, "vingt": 20, "twenty": 20}
_WORD_NUMBER = re.compile(rf"\b({'|'.join(_WORDS)})(?= (?:{'|'.join(_UNITS.values())}))")


@dataclass(frozen=True)
class Quantity:
    value: float
    unit: str | None = None
    period: str | None = None

    def agrees_with(self, other: Quantity) -> bool:
        """Same value, and no contradiction in the unit ("10 days" and "10 €") or the period."""
        return (self.value == other.value
                and (None in (self.unit, other.unit) or self.unit == other.unit)
                and (None in (self.period, other.period) or self.period == other.period))


def _unit_in(text: str) -> str | None:
    """The first unit written in a column name: "Durée (jours ouvrés)", "Jours max / semaine"."""
    found = [(match.start(), unit) for unit, pattern in _UNITS.items()
             if (match := re.search(rf"(?<![a-z])(?:{pattern})", text))]
    return min(found)[1] if found else None


def _period_in(text: str) -> str | None:
    """The period written right after a unit: "€ par mois"."""
    match = _PER.match(text)
    return next((name for name, words in _PERIODS.items() if match and re.fullmatch(words, match[1])), None)


def table_cells(line: str) -> list[tuple[str, str]]:
    """(column name, value) pairs of a table row, or the whole line with no name."""
    if " | " not in line:
        return [("", line)]
    return [(name, value) if colon else ("", cell)
            for cell in line.split(" | ") for name, colon, value in [cell.partition(": ")]]


def quantities(text: str) -> list[Quantity]:
    """"46 000 €", "46,000 €" and "€46000" are the same quantity, and "2,80" is 2.8."""
    found = []
    for line in text.split("\n"):
        for name, value in table_cells(line):
            name, value = fold(name), fold(value)
            value = re.sub(r"(?<=\d)[ ,.](?=\d{3}(?!\d))", "", value)
            value = _WORD_NUMBER.sub(lambda match: str(_WORDS[match[1]]), value)
            for match in _NUMBER.finditer(value):
                after = value[match.end():].lstrip()
                after = _RANGE.sub("", after, count=1) if _RANGE.match(after) else after  # "5 à 10 ans"
                unit, rest = None, after
                for candidate, pattern in _UNITS.items():
                    if written := re.match(pattern, after):
                        unit, rest = candidate, after[written.end():]
                        break
                if before := _BEFORE.search(value[:match.start()]):
                    unit = "dinar" if before[1] == "tnd" else "euro"
                period = _period_in(rest) if unit else next(
                    (p for p, names in _PERIODS.items() if re.search(rf"/ ?(?:{names})\b", name)), None)
                found.append(Quantity(float(match[1].replace(",", ".")), unit or _unit_in(name), period))
    return found


MONTHS = {name: number for number, names in enumerate((
    "janvier january", "fevrier february", "mars march", "avril april", "mai may", "juin june", "juillet july",
    "aout august", "septembre september", "octobre october", "novembre november", "decembre december"), 1)
    for name in names.split()}
_DATE = re.compile(rf"\b(?P<y1>20\d\d)-(?P<m1>\d\d)-(?P<d1>\d\d)\b"
                   rf"|\b(?P<d2>\d{{1,2}})(?:er|st|nd|rd|th)? (?:of )?(?P<m2>{'|'.join(MONTHS)})\b(?:,? (?P<y2>20\d\d))?"
                   rf"|\b(?P<m3>{'|'.join(MONTHS)}) (?P<d3>\d{{1,2}})(?:st|nd|rd|th)?\b(?:,? (?P<y3>20\d\d))?")


def split_dates(text: str) -> tuple[set[tuple[int, int, int | None]], str]:
    """Dates as (month, day, year or None), and the text without them."""
    text, found = "\n".join(fold(line) for line in text.split("\n")), set()
    for m in _DATE.finditer(text):
        month = int(m["m1"]) if m["m1"] else MONTHS[m["m2"] or m["m3"]]
        year = m["y1"] or m["y2"] or m["y3"]
        found.add((month, int(m["d1"] or m["d2"] or m["d3"]), int(year) if year else None))
    return found, _DATE.sub(" ", text)


_OPEN_QUESTION = re.compile(r"\b(combien|quel(le)?s?|quand|comment|que|qu'|how|what|which|when)\b")


def stated_conditions(question: str) -> list[Quantity]:
    """Numbers that describe the case in an open question: "Combien de jours pour 12 ans d'ancienneté ?".

    In "Is the cap €80?" the number is the claim to verify, so nothing is returned.
    """
    return quantities(question) if _OPEN_QUESTION.search(fold(question)) else []


_DENIED = re.compile(r",? ?(?:et |and |but |mais )?\b(?:pas|non|not)(?: de| d'| a)? (?:€ ?|eur )?(?P<value>\d+(?:[.,]\d+)?) ?(?:€|eur\b|euros?\b)?")


def _without_denied(answer: str, question: str) -> str:
    """"The cap is €25, not €40" only claims 25 when the 40 comes from the question."""
    asked = {quantity.value for quantity in quantities(question)}
    return _DENIED.sub(lambda m: "" if float(m["value"].replace(",", ".")) in asked else m[0], fold(answer))


def corrects_question(answer: str, question: str) -> bool:
    return _without_denied(answer, question) != fold(answer)


_RATIO = re.compile(r"\b(\d+) (?:[a-z]+ ){1,3}(?:pour|for|per) (?:chaque |every |each |tranche de )?(\d+)\b")


def _reversed_ratio(answer: str, evidence: str) -> bool:
    """"1 day for 5 days given" is not "5 days for 1 day given", with the same numbers and units."""
    known = set(_RATIO.findall(fold(evidence)))
    return any((second, first) in known and (first, second) not in known for first, second in _RATIO.findall(fold(answer)))


_EXCEPTION = re.compile(r"\b(?:sauf|excepte|hormis|a l'exception d\w*|except|unless|excluding|apart from)\b(?P<who>[^.;:,]*)")
_RESTRICTION = re.compile(r"\b(sauf|hors|excepte|hormis|exception|uniquement|seulement|seuls?|except|unless|excluding|only|derogation)\b")


def invented_exception(answer: str, evidence: str, same_language: bool) -> bool:
    """An exception that the evidence does not give. The right numbers elsewhere in the answer prove nothing about it."""
    exceptions = [found["who"] for found in _EXCEPTION.finditer(fold(answer))]
    if not exceptions:
        return False
    return not _RESTRICTION.search(fold(evidence)) or same_language and any(
        not _mentions(evidence, word) for who in exceptions for word in words(who))


def supported(answer: str, evidence: str, question: str) -> bool:
    """Is every number of the answer in the evidence? A number of the question is only accepted as a condition."""
    if _reversed_ratio(answer, evidence):
        return False
    answer = _without_denied(answer, question)
    (claimed_dates, answer), (known_dates, evidence) = split_dates(answer), split_dates(evidence)
    known_dates |= split_dates(question)[0]
    if not all(any(claim[:2] == date[:2] and (None in (claim[2], date[2]) or claim[2] == date[2])
                   for date in known_dates) for claim in claimed_dates):
        return False
    known, conditions = quantities(evidence), stated_conditions(question)
    claims = quantities(answer)
    proven = [claim for claim in claims if any(claim.agrees_with(fact) for fact in known)]
    others = [claim for claim in claims if claim not in proven]
    if others and not proven:
        return False
    return all(any((claim.value, claim.unit) == (condition.value, condition.unit) for condition in conditions)
               for claim in others)


# --- Words ---

_COMMON = set(
    "avec pour dans sur par est sont que qui quoi quel quelle quels quelles combien comment quand une des les aux "
    "mon mes ma son ses leur leurs nos notre vos votre ce cette ces ai ont peut puis avoir etre fait faire plus moins "
    "the and for with what which how many much when does can are his her our your this that have has from into "
    "jour jours mois annee an ans day days month year euro euros montant amount droit".split())
# Different words for the same thing in HR documents, in both languages.
_SAME_MEANING = [set(group.split()) for group in (
    "cooptation parrainage recommandation referral", "mutuelle complementaire sante health",
    "teletravail telework remote distance domicile homeworking", "repas dejeuner diner restaurant meal lunch dinner",
    "demenagement relocation moving", "hotel hebergement nuit lodging", "naissance birth", "mariage wedding marriage",
    "deces death bereavement", "equipement equipment materiel", "anciennete seniority", "partage interessement profit",
    "stage stagiaire stagiaires intern internship", "alternance alternant alternants apprentice", "enfant child children",
)]


def words(text: str) -> set[str]:
    text = re.sub(r"\bnon-(\w)", r"non\1", fold(text))  # "non-cadre" is not a kind of "cadre"
    text = re.sub(r"\bg(\d)\s*(?:-|a|to)\s*g(\d)\b",  # G5-G8 contains G6
                  lambda m: " ".join(f"g{n}" for n in range(int(m[1]), int(m[2]) + 1)), text)
    return {word for word in re.findall(r"[a-z]\w+", text) if (len(word) > 2 or word[1].isdigit()) and word not in _COMMON}


def same_word(first: str, second: str) -> bool:
    """Same word with another ending ("ingénieur", "ingénierie") or the same meaning."""
    if first == second or any(first in group and second in group for group in _SAME_MEANING):
        return True
    shorter = min(len(first), len(second))
    common = next((i for i in range(shorter) if first[i] != second[i]), shorter)
    return common >= max(4, 0.6 * max(len(first), len(second)))


def _mentions(text: str, wanted: str) -> bool:
    return any(same_word(word, wanted) for word in words(text))


# --- Benefits ---

_FRENCH_BENEFIT = re.compile(
    r"\b(primes?|bonus|gratifications?|indemnites?|allocations?|forfaits?|conges?|aides?|cheques?|cartes?)"
    r"(?: (?:exceptionnel|annuel|mensuel|special|supplementaire)\w*)?"
    r" (?:de la |de l'|du |des |de |d'|pour (?=(?:la|le|les|l'|un|une|mon|ma) ?))(?:la |le |les |l'|un |une |mon |ma )?([a-z][\w-]+)")
_FRENCH_LEAVE = re.compile(r"\b(conges?) (sabbatique|parental|maternite|paternite|naissance|mariage|deces|solidaire|formation)\b")
_ENGLISH_BENEFIT = re.compile(r"\b([a-z][\w-]+) (bonus|allowance|leave|grant|premium|voucher|subsidy)\b")
_ENGLISH_BENEFIT_FOR = re.compile(r"\b(bonus|allowance|leave|grant) for (?:a |an |the |my )?([a-z][\w-]+)")
_TOO_GENERAL = set(
    "annee mois jour jours salarie salaries employe employes entreprise societe travail base plus moins tous cadre cadres "
    "manager equipe mednumtrust the a an my our your this that any no of is annual monthly yearly daily weekly paid unpaid "
    "total maximum minimum extra additional company on take have special much what which days day employee employees "
    "to and or after before for target work".split())
# What a passage must call the benefit to prove something about it: "10 € de titre-restaurant, aussi en télétravail"
# says nothing about a telework allowance.
_KINDS = [set(group.split()) for group in (
    "prime primes bonus gratification gratifications",
    "indemnite indemnites indemnisation allocation allocations allowance allowances package forfait subvention subsidy "
    "remboursement remboursements reimbursement",
)]


def benefits(text: str) -> set[tuple[str, str]]:
    """(kind, subject) of the benefits named in a text: "prime de naissance" gives ("prime", "naissance")."""
    text = fold(text)
    found = {(m[1], m[2]) for pattern in (_FRENCH_BENEFIT, _FRENCH_LEAVE, _ENGLISH_BENEFIT_FOR)
             for m in pattern.finditer(text)}
    found |= {(m[2], m[1]) for m in _ENGLISH_BENEFIT.finditer(text)}
    return {(kind, subject) for kind, subject in found if not set(subject.split("-")) <= _TOO_GENERAL}


def describes(heading: str, content: str, benefit: tuple[str, str]) -> bool:
    """Does one line or sentence, read with its heading, speak about this benefit?

    The kind counts too: "Naissance : 3 jours" says nothing about a "prime de naissance".
    """
    kind, subject = benefit
    names = next((group for group in _KINDS if kind in group), None)
    for part in re.split(r"\n|(?<=[.;!?])\s", content):
        part = f"{heading} {part}"
        if all(_mentions(part, word) for word in subject.split("-") if word not in _TOO_GENERAL) \
                and (names is None or words(part) & names):
            return True
    return False


# --- Tables ---

PLACES = ("paris", "lyon", "tunis", "autres villes")
_NOTES = ("remarque", "renouvellement", "justificatif", "condition", "conditions")


def applicable_rows(content: str, case: Iterable[str]) -> str:
    """Keep the table rows that match the words of the case best, and the columns of the city it names.

    The small model often reads the wrong row. Without any match the table stays complete.
    A word found in one row says more than a word found in many: in "naissance de mon enfant",
    "naissance" chooses the row because "enfant" is in several.
    """
    case = set(case)
    lines = content.split("\n")
    labels = {index: words(table_cells(line)[0][1]) for index, line in enumerate(lines) if " | " in line}
    scores = dict.fromkeys(labels, 0.0)
    for word in case:
        matching = [index for index, label in labels.items() if any(same_word(word, other) for other in label)]
        for index in matching:
            scores[index] += 1 / len(matching)
    best = max(scores.values(), default=0)
    kept = [line for index, line in enumerate(lines) if best == 0 or scores.get(index, best) == best]
    others = [place for place in PLACES if place not in case]
    if len(others) < len(PLACES):
        kept = [" | ".join(cell for cell in line.split(" | ") if fold(cell).split(":")[0] not in others) for line in kept]
    return "\n".join(kept)


def missing_notes(answer: str, content: str) -> list[tuple[str, str]]:
    """What the answer leaves out of the table row it comes from: its conditions, or the amount itself."""
    claims, table = quantities(answer), [line for line in content.split("\n") if " | " in line]
    rows = [line for line in table if any(claim.unit and claim.agrees_with(fact) for claim in claims for fact in quantities(line))]
    if len(table) == 1:
        rows = table
    if len(rows) != 1:  # the row is not certain
        return []
    _, *cells = table_cells(rows[0])
    notes = []
    amounts = {name: {fact.value for fact in quantities(value)} for name, value in cells if quantities(value)}
    if amounts and not any(values & {claim.value for claim in claims} for values in amounts.values()):
        notes = [(name, value) for name, value in cells if name in amounts and fold(name) not in _NOTES]
    for name, value in cells:
        if fold(name) in _NOTES and not already_said(answer, value):
            notes.append((name, value))
    return notes


def missing_sentences(answer: str, section: str, content: str) -> list[str]:
    """Sentences with a number that the answer leaves out of a FAQ entry: the whole entry answers one question."""
    if not section.rstrip().endswith("?") or " | " in content:
        return []
    said = {quantity.value for quantity in quantities(answer)}
    sentences = re.split(r"(?<=[.!])\s+", content.strip())
    return [sentence for sentence in sentences if {quantity.value for quantity in quantities(sentence)} - said]


def already_said(answer: str, note: str) -> bool:
    """Most words of the note and all its numbers are in the answer."""
    wanted = words(note)
    numbers = {quantity.value for quantity in quantities(note)} - {quantity.value for quantity in quantities(answer)}
    return not numbers and sum(_mentions(answer, word) for word in wanted) >= len(wanted) / 2

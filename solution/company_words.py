"""Company words: recognise a learned one in any form, and notice one that nobody explained.

"Combien de Zéphyrs avons-nous ?" has no answer before HR says what a Zéphyr is. The small model answers anyway: it
counts everybody, or looks for a person with this name. So a word that counts or lists people and that is in no
document, table, rule or example is asked back, without calling the model.
"""
from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path

from auth import Role, UserContext
from countries import COUNTRY_NAMES
from database import transaction
from guardrails import fold

ROOT = Path(__file__).resolve().parent
SEED = ROOT.parent / "data" / "nl2sql_seed"
_WORD = re.compile(r"[^\W_]+")

# --- Forms of a word ---

_ENDINGS = (("eus", "eur"), ("ric", "eur"), ("au", "al"), ("y", "i"))


def stem(word: str) -> str:
    """The same text for the singular, the plural and the feminine: "infirmière", "Infirmiers" -> "infirmier"."""
    word = re.sub(r"[sx]$", "", fold(word))
    word = re.sub(r"e$", "", word) if len(word) > 3 else word
    for ending, other in _ENDINGS:
        if len(word) > 4 and word.endswith(ending):
            word = word[:-len(ending)] + other
            break
    return re.sub(r"(.)\1", r"\1", word)


def _stems(text: str) -> list[str]:
    return [stem(word) for word in _WORD.findall(text)]


def same_term(first: str, second: str) -> bool:
    return _stems(first) == _stems(second)


def mentions(text: str, term: str) -> bool:
    """Is the term in the text, word for word, whatever their forms?"""
    said, wanted = _stems(text), _stems(term)
    return bool(wanted) and any(said[i:i + len(wanted)] == wanted for i in range(len(said) - len(wanted) + 1))


# --- What the assistant knows ---

# Everyday words that can be counted or listed. The HR words come from the tables, the rules and the documents.
_EVERYDAY = """
personne gens membre monde homme femme collegue collaborateur effectif employe salarie travailleur subordonne adjoint
responsable chef directeur directrice dirigeant patron cadre technicien ingenieur developpeur commercial comptable juriste
analyste consultant prestataire interimaire stagiaire alternant apprenti etudiant candidat recrue nouveau nouvel nouvelle
arrivant arrivee depart sortie entree embauche recrutement demission licenciement retraite rupture mutation promotion
ancien ancienne jeune senior junior debutant expert parent pere mere enfant conjoint malade absent present
jour journee semaine mois trimestre semestre annee an heure minute fois date periode delai duree
demande validation refus conge vacances absence arret maladie formation cours session inscription inscrit participant
evaluation entretien note score poste offre vacance candidature equipe departement service direction site bureau agence
ville pays lieu contrat temps plein partiel salaire remuneration paie prime bonus augmentation grade niveau metier famille
euro budget cout prix montant plafond total moyenne ticket titre repas nuit hotel trajet deplacement kilometre voyage
document politique regle article chapitre page charte procedure accord avantage garantie assurance question reponse point
exemple element information donnee chose type sorte categorie groupe liste genre sexe age anciennete langue projet client
reunion materiel ordinateur telephone badge vehicule place autre meme tous toutes plusieurs certain actif inactif actuel
people person persons staff employee worker member man men woman women colleague coworker teammate boss manager lead leader
head executive engineer developer technician accountant lawyer analyst contractor intern apprentice trainee student
candidate applicant hire hires newcomer joiner leaver departure arrival resignation dismissal retirement termination
new old young senior junior current active inactive former recent full part time remote onsite hybrid male female
day week month quarter year hour minute time date period deadline duration request approval rejection leave holiday
vacation absence sick training course class session enrollment review appraisal rating score job position opening vacancy
posting application team department division unit office location city country contract salary pay wage bonus raise
promotion grade level role family euro budget cost price amount cap limit total average meal night hotel trip travel
document policy rule article page charter procedure agreement benefit insurance question answer point example item
information data thing type kind category group list gender age seniority language project customer meeting laptop phone
other same all many several some different open filled pending approved rejected completed mandatory
"""
_FUNCTION_WORDS = set(
    "le la les un une des de du d l au aux a et ou en dans sur sous par pour avec sans chez entre vers qui que quoi dont ou ce cet "
    "cette ces mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs je j tu il elle on nous vous ils elles me m te t "
    "se s y ne n pas plus moins est sont etait etaient ete ont as avez avons avait avaient sera seront etre avoir encore toujours "
    "deja actuellement aujourd hui combien quel quelle quels quelles si tout tres the an of to in at by for from with without "
    "and or is are was were be been do does did have has had we our us you your they their them i my me it its this that these "
    "those there any no not who which what when where how currently now still more less than as per each every on".split())


@lru_cache(maxsize=1)
def _file_words() -> str:
    """Everyday words, countries, and the HR vocabulary of the seed files and of our own rules, examples and topics."""
    parts = [_EVERYDAY, *COUNTRY_NAMES]
    parts += [(SEED / name).read_text(encoding="utf-8") for name in ("data_dictionary.md", "business_rules.md")]
    parts += [json.loads(line)["question"] for line in (SEED / "examples.jsonl").read_text(encoding="utf-8").splitlines() if line]
    folder = ROOT / "nl2sql"
    parts += [example["question"] for example in json.loads((folder / "examples.json").read_text(encoding="utf-8"))]
    rules = json.loads((folder / "rules.json").read_text(encoding="utf-8"))
    parts += [rule["topics"] for name, rule in rules.items() if name != "_comment"]
    parts += json.loads((folder / "table_topics.json").read_text(encoding="utf-8")).values()
    return "\n".join(parts)


_REFERENCE = """
SELECT name || ' ' || code FROM hr.departments
UNION ALL SELECT name || ' ' || city || ' ' || country FROM hr.sites
UNION ALL SELECT title || ' ' || job_family || ' ' || grade FROM hr.job_positions
UNION ALL SELECT title || ' ' || coalesce(category, '') FROM hr.trainings
UNION ALL SELECT label || ' ' || leave_type_code FROM hr.leave_types
UNION ALL SELECT d.title || ' ' || coalesce(c.section, '') || ' ' || c.content
          FROM document_chunks c JOIN documents d ON d.id = c.document_id WHERE d.status = 'published'
"""
PREFIX = 7  # "démissionnaires" is known from "démission"


def _key(word: str) -> str:
    return stem(word)[:PREFIX]


_vocabularies: dict[Role, frozenset[str]] = {}


def vocabulary(user: UserContext) -> frozenset[str]:
    """Every word the assistant has seen, as short stems. The documents depend on the role, so one set for each role.

    Read once: the documents and the reference tables change only with a new ingestion, which restarts the service.
    """
    if user.role not in _vocabularies:
        with transaction(user) as conn:
            rows = [row[0] for row in conn.execute(_REFERENCE).fetchall()]
        # Job titles are written "Développeur(se)": the part in brackets is an ending, not a word.
        text = "\n".join([_file_words(), *(re.sub(r"\(\w+\)", "", row) for row in rows)])
        _vocabularies[user.role] = frozenset(_key(word) for word in _WORD.findall(text))
    return _vocabularies[user.role]


# --- A word nobody explained ---

# Where the question counts, lists or measures a group of people or things. Applied to words joined by one space.
_ALL = r"(?:(?:tous|toutes|all|of|de|des|d|les|nos|mes|the|our|any|total|exact|mon|my|differents|different) )*"
_GROUP = re.compile(
    r"\b(?:combien (?:\w+ ){0,6}?(?:de|d)"
    r"|(?:nombre|liste|listes|lister|listez|part|proportion|pourcentage|moyen|moyenne|median|mediane|repartition)"
    r"|qui sont|how many|(?:number|list|share|percentage|proportion|breakdown)|who are"
    r"|(?:average|mean|median|total) (?:\w+ ){1,2}(?:of|for))"
    rf" {_ALL}(?P<group>\w+)(?: (?P<next>\w+))?")
_GENERIC_PEOPLE = {stem(word) for word in
                   "salarie employe personne collaborateur collegue gens membre employee people person staff colleague member".split()}
_ENGLISH_ADJECTIVES = {stem(word) for word in "active current new former senior junior remote female male full part recent other".split()}
_QUOTED = re.compile(r"[«“\"]\s*([^«»“”\"]{3,40}?)\s*[»”\"]")
# "les Zéphyrs", "the Night Owls": a capital letter after a plural article is a name given to a group.
_NAMED_GROUP = re.compile(r"\b(?:[Ll]es|[Dd]es|[Aa]ux|[Nn]os|[Tt]he|[Oo]ur|[Aa]ll) "
                          r"((?:[A-ZÀ-Ý][^\W\d_]+ ){0,2}[A-ZÀ-Ý][^\W\d_]{2,}s)\b")


def _candidates(question: str) -> list[str]:
    """The words of the question that name a group, as written."""
    words = _WORD.findall(question)
    folded = " ".join(fold(word) for word in words)
    found = [quoted for quoted in _QUOTED.findall(question) if len(quoted.split()) <= 4]
    found += [match[1] for match in _NAMED_GROUP.finditer(question)]
    for match in _GROUP.finditer(folded):
        index = folded[:match.start("group")].count(" ")
        found.append(words[index])
        follower = match["next"]
        if not follower or follower in _FUNCTION_WORDS or follower.endswith("ly"):
            continue
        # "active Zephyrs" and "salariés zéphyrs": the second word is the name. A French verb ends with -ent or -ont.
        english = stem(match["group"]) in _ENGLISH_ADJECTIVES
        french = stem(match["group"]) in _GENERIC_PEOPLE and re.search(r"[^n]s$|x$", follower)
        if english or french:
            found.append(words[index + 1])
    return found


def unknown_term(question: str, user: UserContext, learned: dict[str, str]) -> str | None:
    """The first word that names a group and that nothing explains, as written in the question."""
    candidates = [word for word in _candidates(question) if not any(mentions(word, term) or mentions(term, word) for term in learned)]
    if not candidates:
        return None
    known = vocabulary(user)
    for candidate in candidates:
        words = [word for word in _WORD.findall(candidate) if len(word) > 3 and not any(c.isdigit() for c in word)]
        if any(fold(word) not in _FUNCTION_WORDS and _key(word) not in known for word in words):
            return candidate
    return None


_ASKS_PEOPLE = re.compile(r"\b(combien|nombre|liste[rz]?|qui|quels|quelles|lesquels|part|proportion|pourcentage|moyen\w*|median\w*|repartition"
                          r"|how many|number|list|who|which|share|percentage|average|mean|breakdown)\b")


def asks_for_people(question: str) -> bool:
    """Counts, lists or measures a group, so the answer is in the database and not in a document."""
    return bool(_ASKS_PEOPLE.search(fold(question)))


_ASKS_MEANING = re.compile(
    r"\b(qu'est[- ]ce qu|c'est quoi|que (signifie|veut dire|designe)|signification|definition|definir|definis|what (is|are) an?\b"
    r"|what does\b.*\bmean|meaning of|define)")


def asks_meaning(question: str) -> bool:
    """"Qu'est-ce qu'un Zéphyr ?" asks for the definition itself."""
    return bool(_ASKS_MEANING.search(fold(question)))

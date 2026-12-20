"""Country names in French and English, and which ones are in the European Union (27 members in 2026)."""
from __future__ import annotations

import re

from guardrails import fold

_EU = """Allemagne/Germany, Autriche/Austria, Belgique/Belgium, Bulgarie/Bulgaria, Chypre/Cyprus, Croatie/Croatia,
Danemark/Denmark, Espagne/Spain, Estonie/Estonia, Finlande/Finland, France, Grèce/Greece, Hongrie/Hungary,
Irlande/Ireland, Italie/Italy, Lettonie/Latvia, Lituanie/Lithuania, Luxembourg, Malte/Malta, Pays-Bas/Netherlands,
Pologne/Poland, Portugal, République tchèque/Czech Republic, Tchéquie/Czechia, Roumanie/Romania, Slovaquie/Slovakia,
Slovénie/Slovenia, Suède/Sweden"""
# Not every country of the world: one that is missing here is treated as an unknown place, never guessed.
_OTHERS = """Royaume-Uni/United Kingdom/UK, Angleterre/England, Écosse/Scotland, Irlande du Nord/Northern Ireland,
Suisse/Switzerland, Norvège/Norway, Islande/Iceland, Andorre/Andorra, Monaco, Serbie/Serbia, Albanie/Albania, Ukraine,
Russie/Russia, Turquie/Turkey, Maroc/Morocco, Algérie/Algeria, Tunisie/Tunisia, Égypte/Egypt, Libye/Libya, Sénégal/Senegal,
Côte d'Ivoire/Ivory Coast, Cameroun/Cameroon, Nigeria, Kenya, Afrique du Sud/South Africa, Madagascar, Liban/Lebanon,
Israël/Israel, Jordanie/Jordan, Émirats arabes unis/United Arab Emirates, Qatar, Arabie saoudite/Saudi Arabia, Inde/India,
Chine/China, Japon/Japan, Corée du Sud/South Korea, Thaïlande/Thailand, Vietnam, Indonésie/Indonesia, Malaisie/Malaysia,
Singapour/Singapore, Philippines, Australie/Australia, Nouvelle-Zélande/New Zealand, États-Unis/United States/USA, Canada,
Mexique/Mexico, Brésil/Brazil, Argentine/Argentina, Chili/Chile, Colombie/Colombia, Pérou/Peru"""

_IN_EU = {fold(name.strip()): in_eu for names, in_eu in ((_EU, True), (_OTHERS, False)) for name in re.split("[/,]", names)}
COUNTRY_NAMES = tuple(_IN_EU)


def find_countries(text: str) -> dict[str, bool]:
    """The countries named in a text, as they are written there, and whether each one is in the EU."""
    words = re.findall(r"[\w-]+(?:['’]\w+)?", text)
    found, start = {}, 0
    while start < len(words):
        for size in (3, 2, 1):  # the longest name first: "Irlande du Nord" is not "Irlande"
            written = re.sub(r"^[ldLD]['’]", "", " ".join(words[start:start + size]))
            if fold(written) in _IN_EU:
                found[written] = _IN_EU[fold(written)]
                break
        start += size
    return found

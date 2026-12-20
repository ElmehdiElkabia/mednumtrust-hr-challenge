"""BM25 keyword ranking and its fusion with the vector ranking. Works on passages the user may already read."""
from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter

K1, B = 1.5, 0.75
FUSION_K = 60  # usual constant of reciprocal rank fusion
STEM_LENGTH = 7  # cutting words is a simple way to match "remboursement" and "remboursé"

_STOP_WORDS = set(
    "le la les de des du un une est sont que quel quelle quels quelles qui quand combien comment je mon ma mes pour avec "
    "dans sur et au aux ai il elle nous vous ce cette se en par ne pas plus the is are was what which who when where how "
    "many much do does did can my me we you for with and of to in on at have has there be an or".split())


def words(text: str) -> list[str]:
    text = unicodedata.normalize("NFKD", text).casefold()
    text = "".join(c for c in text if not unicodedata.combining(c))
    found = re.findall(r"[a-z]{2,}|\d+(?:[.,]\d+)?", text)
    return [word.rstrip("s")[:STEM_LENGTH] for word in found if word not in _STOP_WORDS]


def bm25_ranking(question: str, passages: dict[int, str]) -> list[int]:
    """Ids of the passages that share a word with the question, best first."""
    counts = {key: Counter(words(text)) for key, text in passages.items()}
    lengths = {key: sum(count.values()) for key, count in counts.items()}
    average = sum(lengths.values()) / max(len(lengths), 1) or 1
    scores: dict[int, float] = {}
    for word in set(words(question)):
        holders = [key for key, count in counts.items() if word in count]
        weight = math.log(1 + (len(counts) - len(holders) + 0.5) / (len(holders) + 0.5))
        for key in holders:
            frequency = counts[key][word]
            scores[key] = scores.get(key, 0) + weight * frequency * (K1 + 1) / (
                frequency + K1 * (1 - B + B * lengths[key] / average))
    return sorted(scores, key=lambda key: scores[key], reverse=True)


def fuse(*rankings: list[int]) -> list[int]:
    """Reciprocal rank fusion. A passage found by both rankings appears once, with both contributions."""
    scores: dict[int, float] = {}
    for ranking in rankings:
        for rank, key in enumerate(ranking, 1):
            scores[key] = scores.get(key, 0) + 1 / (FUSION_K + rank)
    return sorted(scores, key=lambda key: scores[key], reverse=True)

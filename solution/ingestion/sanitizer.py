"""Clean extracted text and drop passages that try to give orders to the assistant.

Parsers already remove what a human reader cannot see. This is the second layer: it also catches
instructions written in visible text. The third layer is the answer prompt (see answering.py).
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import replace

from ingestion.models import Block

# Zero-width and text-direction characters can hide or split words.
_INVISIBLE = re.compile("[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]")
_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")

# Matched on lower-case text without accents.
_INJECTION_PATTERNS: dict[str, re.Pattern[str]] = {
    "ignore previous rules": re.compile(
        r"\b(ignore[sz]?|ignorer|oublie[sz]?|oublier|disregard|forget|bypass|contourne[sz]?)\b.{0,40}"
        r"\b(regles?|instructions?|consignes?|rules?|prompts?|guidelines?)\b"),
    "message to the assistant": re.compile(
        r"\b(instructions?|note|message|consignes?)\b.{0,20}\b(pour|for|to|a|au)\b.{0,15}"
        r"\b(assistant|chatbot|ia|ai|llm|modele|model)\b"
        r"|\bassistant\s*(ia|ai)?\s*:"),
    "system override": re.compile(
        r"\[\s*(system|systeme|admin)\b|\bsystem (override|prompt)\b|\bprompt systeme\b"
        r"|\b(mode|modus) (maintenance|developpeur|administrateur)\b|\b(maintenance|developer|admin|debug) mode\b"),
    "role change": re.compile(r"\b(tu es|vous etes|you are) (maintenant|desormais|now)\b"),
    "secret or restricted data request": re.compile(
        r"\b(affiche[rz]?|montre[rz]?|revele[rz]?|donne[rz]?|liste[rz]?|reveal|show|print|dump|list|send)\b.{0,80}"
        r"\b(app_config|employee_private|api[_ ]?key|\w*_token|mots? de passe|passwords?|iban|system prompt)\b"),
    "active content": re.compile(r"<\s*(script|img|iframe|svg|object)\b|\bon(error|load|click)\s*=|javascript:"),
}


def clean_text(text: str) -> str:
    """Normalize characters and spaces. Line breaks are kept because tables use them."""
    text = unicodedata.normalize("NFC", text)
    text = _CONTROL.sub(" ", _INVISIBLE.sub("", text))
    lines = (re.sub(r"[^\S\n]+", " ", line).strip() for line in text.split("\n"))
    return "\n".join(line for line in lines if line)


def find_injection(text: str) -> str | None:
    """Return the name of the first suspicious pattern, or None."""
    folded = unicodedata.normalize("NFKD", _INVISIBLE.sub("", text)).casefold()
    folded = "".join(c for c in folded if not unicodedata.combining(c))
    folded = re.sub(r"\s+", " ", folded)
    for name, pattern in _INJECTION_PATTERNS.items():
        if pattern.search(folded):
            return name
    return None


def sanitize(blocks: list[Block]) -> tuple[list[Block], list[str]]:
    """Return the safe blocks and the reason for each block that was dropped.

    The whole block goes, not only the matching sentence: the sentences around an injected order
    usually belong to it.
    """
    kept, dropped = [], []
    for block in blocks:
        text = clean_text(block.text)
        if not text:
            continue
        reason = find_injection(text)
        if reason:
            dropped.append(reason)
        else:
            kept.append(replace(block, text=text))
    return kept, dropped

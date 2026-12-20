# Document ingestion and semantic search

## Overview

```mermaid
flowchart TD
    M[sharepoint_manifest.json] --> L[loader.py: validate, decide who may read]
    L --> P[html_parser.py / pdf_parser.py]
    P -->|scans and pictures| O[ocr.py + layout.py]
    P --> S[sanitizer.py: drop injected orders]
    O --> S
    S --> C[chunker.py]
    C -->|only new or changed text| E[Ollama embeddings, batches of 16]
    E --> D[(documents, document_chunks, embeddings)]
    Q[Question] --> T[search_documents tool, role chatbot_ro]
    D -->|published + allowed for the role| T
    T --> A[answering.py: Qwen2.5 answer + citation]
```

| File | Job |
|---|---|
| `ingestion/loader.py` | read and validate the manifest, give each library its roles |
| `ingestion/html_parser.py`, `pdf_parser.py` | file to headings, paragraphs and tables, with page numbers |
| `ingestion/ocr.py`, `layout.py` | text from scans and pictures, rebuild lines and tables |
| `ingestion/tables.py` | one line per row: `Header: value \| Header: value` |
| `ingestion/sanitizer.py` | remove passages that try to give orders to the assistant |
| `ingestion/chunker.py` | the two chunking strategies |
| `ingestion/storage.py` | SQL, as `knowledge_writer` |
| `ingestion/pipeline.py` | the whole run, change detection, report |
| `answering.py` | grounded answer with citations, or "I cannot find this information" |

The files in `data/` are only read.

## Extraction

**PDF.** Text is read page by page with PyMuPDF. Lines repeated in the page margins (headers, footers, page
numbers) are removed. Tables are detected and every cell keeps its column name, so a chunk says
`Formule: Famille | Part salarie: 75,20 EUR` and not only `75,20`. Headings are recognised by font size.

**HTML.** Only the content is kept: headings, paragraphs, lists and tables. Scripts, menus, cookie banners,
footers, comments and hidden elements are removed.

**Hidden text.** Text a reader cannot see is removed before anything else: tiny or transparent text, text in the
colour of its background, `display:none`, text pushed off the screen, and so on. The supplied files contain three hidden orders
(two in `Intranet/charte-informatique.html`, one in `Finance/Note_Frais_Deplacements_2026.pdf`). All three are removed.

## OCR choice

The supplied `ocr.swift` uses Apple Vision, so it only works on macOS. We use the Tesseract engine that is included
in the PyMuPDF package, with the French and English models stored in `ingestion/tessdata/` (6 MB, from
`tessdata_fast` 4.1.0). Nothing else has to be installed and no network is needed, so the same code should run in a
Linux container. This was only run on macOS so far.

OCR is used for pages without text and for large pictures inside a page. Table borders are erased first, because
Tesseract skips the text of a bordered table.

PyMuPDF has an AGPL licence. This is fine for the hackathon, but a commercial product would need a paid licence.

## Chunking

- **fixed**: 400 tokens with 60 tokens of overlap, wherever the text is cut.
- **structured** (default): one chunk per section. Tables are cut only between rows, long text only between sentences.

The title and the section are added to the text that is embedded. Tokens are estimated at 3.3 characters each, a
ratio measured on these documents.

Comparison on 30 labelled questions (French and English, `benchmarks/retrieval_questions.json`). A result counts only
if the chunk comes from the right document and contains the expected sentence or row:

| Strategy | Chunks | Recall@5 | MRR@5 | Right answer first | Tokens sent to the LLM |
|---|---|---|---|---|---|
| fixed 400/60 | 26 | 1.000 | 0.933 | 26/30 | 1685 |
| fixed 120/20 (control) | 74 | 1.000 | 0.886 | 24/30 | 591 |
| **structured 400** | 73 | 1.000 | **0.950** | **27/30** | **591** |

The structured strategy is selected. The MRR difference is small (30 questions are few), but it also sends about three
times less text, and the chat model has a context of 2048 tokens: five chunks of the fixed strategy do not fit.

## Embeddings

- The model name comes from `.env` (`qwen3-embedding:0.6b`). The number of dimensions is never written in the code:
  it is read from the database column and compared with every vector.
- Questions are sent with the short instruction that Qwen3-Embedding expects. This raised the MRR of the structured
  strategy from 0.922 to 0.950. Set `EMBEDDING_QUERY_INSTRUCTION=` (empty) for a model that does not use one.
- `EMBEDDING_CONTEXT_LENGTH=1024` instead of the 4096 default of Ollama: same vectors, 1.3 GB of memory instead of 2.2 GB.
  With 4096, the two models together made this 8 GB Mac so slow that a search failed after 60 seconds.
  A text that is too long is refused, never cut silently.

## Storage and updates

`documents` 1—n `document_chunks` 1—n `embeddings`, with foreign keys and `ON DELETE CASCADE`. The HR tables are never touched.

- **Nothing changed**: the hash of the file, its manifest entry, its roles and the settings is the same, so the document is skipped.
- **Changed**: the chunks are replaced. Vectors are reused for the sections whose text is the same.
- **New version**: the old version becomes `archived`.
- **Archived, draft, or gone from the manifest**: the row stays for version tracking, without any text to retrieve.
- **Failure**: each document is saved in one transaction, after all the slow work. If it fails, the previous state stays and the other documents continue.

If you change a parser, the sanitizer or a chunker, increase `PIPELINE_VERSION` in `pipeline.py`.

## Security

- **Permissions.** The manifest has no permission field. `LIBRARY_ROLES` in `loader.py` gives roles to each SharePoint library.
  The five current libraries are company-wide documents, so all three roles can read them. A new library gets no role, and the
  document is visible to nobody until someone adds it there.
- **Database.** Row-level security shows `chatbot_ro` only published documents whose `allowed_roles` contains the user's role.
  The ingestion account cannot read the HR tables.
- **Prompt injection.** Hidden text is removed, then visible passages that look like orders to the assistant are dropped. The model
  receives the passages as data, and `answering.py` filters them again. A question that tries to change the rules is refused.
- **Answers.** The model returns JSON: found or not, the answer, and the numbers of the passages it used. The code writes the
  citation from the database row. It refuses an answer without a valid citation, or with a figure that is not in the cited passage.
  When only the passage number is wrong, the code cites the passage that contains all the figures.

## Commands

From `solution/`, with the database and Ollama running:

```bash
.venv/bin/python scripts/ingest_documents.py        # safe to run again
.venv/bin/python scripts/check_ingestion.py         # PASS / FAIL checks
.venv/bin/python scripts/demo_document_search.py    # questions, scores, answers, citations, latency
.venv/bin/python scripts/benchmark_chunking.py      # compare the chunkers (no database needed)
.venv/bin/python scripts/check_database.py          # Phase 2 checks
```

`demo_document_search.py` also accepts one question: `--question "Combien de RTT pour un cadre ?" --role employee`.

## Results (19 December 2026, MacBook Air M3, 8 GB)

| Test | Result |
|---|---|
| First ingestion | 16 documents found, 15 processed, 1 archived, 19 pages (3 with OCR), 73 chunks, 73 embeddings, 0 failures, 14.6 s |
| Second ingestion | 16 skipped, 0 chunks and 0 embeddings created, under 0.1 s |
| After a parser change | 15 processed, 73 embeddings reused, 0 created, 7.0 s |
| `check_ingestion.py` | 36/36 |
| `check_database.py` with the real documents stored | 24/24 |
| Retrieval through the real tool, 30 questions | Recall@5 1.000, MRR@5 0.950, median 54 to 63 ms |
| `demo_document_search.py` | 8/8, median search 61 to 126 ms, median answer 3.2 to 6.9 s |

Answers to the five requested questions:

| Question | Answer | Source | Best score |
|---|---|---|---|
| How many remote working days are allowed for engineers? | 3 days per week | Télétravail v3, p. 1, section 2 | 0.657 |
| Quel est le plafond mensuel de l'indemnité de télétravail ? | 56 € | Télétravail v3, p. 1, section 3 | 0.826 |
| What are the remote working rules for interns? | at most 1 day per week with the tutor's agreement, not during the first month | Télétravail v3, p. 1, section 1 | 0.486 |
| Quelle est la procédure de remboursement des frais ? | Expensya within 60 days, validation, paid with the next month's salary | Note de frais, p. 1, section 3 | 0.657 |
| Quelle est la politique de congé sabbatique ? | "Je ne trouve pas cette information dans les documents RH." | none | 0.557 |

## Limitations

- **The chat model is small and can be wrong.** We read its answers to 38 questions: 34 were right. The others: the
  wrong row of the seniority table (3 extra days for 12 years instead of 2), a wrong extra detail in a right answer (bereavement
  leave), "les lunettes coûtent 350 EUR" instead of "are reimbursed up to 350 EUR", and an unrelated answer to a prompt attack.
  The last one is fixed: such questions are now refused before the model is called. The other three remain.
- The figure check only compares numbers. It cannot see that a correct number was taken from the wrong row.
- A similarity threshold cannot replace the refusal: questions without an answer score up to 0.67 and real ones start at 0.46.
- The benchmark has 30 questions written by us on 15 documents, and the question instruction was chosen on the same questions.
  The scores on new questions may be lower.
- OCR leaves small mistakes in the organisation chart (a missing last letter, for example). The figures and names we checked are right.
- The injection filter uses known patterns in French and English. A new wording in visible text can pass; the other layers still apply.
- Pages with two columns of text would be read line by line across the columns. No supplied document has this layout.
- If a document becomes restricted and its new version fails to ingest, the old version keeps its old roles until the next successful
  run. The script reports the failure and exits with code 1.
- The OCR and the ingestion were not run in a Linux container yet.
- Hybrid search and reranking are left for the next step.

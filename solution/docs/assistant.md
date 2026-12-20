# The assistant: agent, data questions, memory and `/chat`

## Start and try

PostgreSQL and Ollama must be running (see [database.md](database.md)). From `solution/`:

```bash
uv pip install --python .venv/bin/python -r requirements.txt
.venv/bin/python scripts/setup_database.py          # once: views, roles and memory tables
.venv/bin/uvicorn api:app --host 127.0.0.1 --port 8000
```

```bash
.venv/bin/python scripts/smoke_chat.py              # 23 real questions through /chat
.venv/bin/python scripts/check_conversations.py     # follow-ups, remote work from abroad and weekly schedules, 1 minute
.venv/bin/python scripts/check_decisions.py         # remote-work limits, own pay on a date, claims in a question, 1 minute
.venv/bin/python scripts/check_chat_security.py     # security checks, no language model, a few seconds
.venv/bin/python scripts/check_answers.py           # group sizes, leave years, evidence, follow-ups, languages: no model
.venv/bin/python scripts/benchmark_hybrid.py        # vector search against hybrid search
```

`POST /chat` and `POST /feedback` follow section 4 of the challenge README. `GET /health` checks the database.

## What happens to a question

1. **Guardrails** ([guardrails.py](../guardrails.py)): attacks, secrets, private data and questions about a colleague's
   personal data are refused before any model call. The role comes from `user` in the request, never from the message.
2. **Follow-up** ([agent.py](../agent.py)): "Et par jour ?" is completed with the topic of the previous question of the
   same user in the same session. The completed question goes through the guardrails again. When the message only changes
   the year, the kind of leave or the day ("Et pour 2026 ?", "Et les RTT ?"), the new value simply replaces the old one in
   the previous question, without the model. Nothing is taken from the previous answer: the data is read again with the
   rights of the current user. "Et pour 2026 ?" without a previous question, or after a refusal, asks what is meant.
   An empty or blank message gets a request for the question, without the model. In a message of more than 450 characters
   the guardrails read everything, then the search and the prompts get the sentences that ask something and the facts just
   before them (`main_question`).
3. **Fixed questions** ([intents.py](../intents.py)): leave balances (own, or a report's for a manager), the asker's own
   salary, the range of a grade and the average salary of a manager's own team use a fixed query with bound parameters.
   A salary is the latest one in effect on the day asked about: the date given, the end of the month or year, or the
   reference date. The answer gives that day and the date the salary started. Before the hire date there is no row and no
   amount. "Combien ai-je été payé en 2024 ?" asks for details, because the amounts paid are not in the data.
4. **Remote-work rules** ([remote_work.py](../remote_work.py)): "Can I work from Spain?" and "Can I work from home on
   Monday and Tuesday?" need a comparison that the small model gets wrong. The code searches the policy in French, reads
   the limit, the days on site and the exceptions in the passages found, and compares them with the question. No amount or
   day of the policy is written in the code. An explicit total ("four days a week, including Monday") counts before the
   days named, "Thursday to Tuesday" is checked as two weeks, and stays of the same year are added, but not alternatives
   ("or"), days after "including" or different years. Remote work from Spain on a Tuesday gets both rules, each with its
   source. [countries.py](../countries.py) lists the EU members. An unknown place is not guessed.
5. **Company words** ([company_words.py](../company_words.py)): "Combien de Zéphyrs avons-nous ?" has no answer before HR
   explains the word. A word that counts, lists or measures a group and that is in no table, rule, example or document is
   asked back, without the model. If a learned word has a close meaning, it is proposed, never applied. A question about a
   learned word goes to the database, and "Qu'est-ce qu'un Zéphyr ?" gets the definition.
6. **Route**: the model chooses `documents`, `database`, `both`, `clarify` or `greeting`. Three rules correct it: what is
   permitted is a policy (`documents`), a number of people is a fact (`database`), and a personal question that depends on
   the job, grade or seniority needs `both`.
7. **Tools**: the route calls registered tools only (`tools/registry.py`), which check the role and the arguments.
   - `documents`: hybrid search, then an answer from the passages with citations, or "I cannot find this".
   - `database`: generated SQL. The sentence must contain every value of the result, with the right unit and no other
     number. Otherwise the plain values are shown.
   - `both`: the person's own job facts (`hr.my_profile`) plus the passages.
8. **Evidence** ([evidence.py](../evidence.py)): see below.
9. **Output scan**: if a protected value appears in the answer, the rows or a source snippet, the reply becomes a refusal.
   HTML and images are removed.
10. **Log**: question, rewritten question, route, SQL, sources, latency and refusal in `memory.messages`. The service log
   gives the reason of a failure as a code (`unknown_table`, `grouping`, `invented_period`, `execution_42703`,
   `unsupported_claim`...), without private values. With `DEBUG=true` in `.env`, the log also gives one line per answer
   with the time and the number of calls of each step ([timing.py](../timing.py)): no question and no value.

### Evidence for an answer from the documents

The model and the check read the same text. In a table, only the rows for the job, grade, seniority or city of the question
(or of the person asking) are kept. When the best passage has such a row, the model reads this passage alone first.
Then, without a model:

- every number must be in the cited passage with the same value and unit. A number of the question is not a proof;
- the benefit must be the same one: the amount of a profit-sharing bonus does not prove a "birth bonus";
- a condition written in the row used ("mandatory on Tuesday") is added when the answer leaves it out, and so is a
  sentence with a number of the FAQ entry used;
- "€25, not €40" is accepted when the 40 comes from the question: only the 25 must be proven;
- an exception ("sauf pour ...") must be in the passage, and "1 day for 5 given" does not prove "5 days for 1 given";
- without evidence the assistant says it cannot find the answer and gives no source.

## Access to HR data

The database enforces the rules of `business_rules.md`. `chatbot_ro` reads the views of the schema `hr`, not the tables.

| View | employee | manager | hr_admin |
|---|---|---|---|
| `employees`: name, work e-mail, department, job, site, manager | all active | all active | all |
| `employees`: gender, dates, contract, working time | own | own | all |
| `turnover` (per year) | none | none | all |
| `leave_*`, `training_enrollments`, `performance_reviews` | own | own and team (direct and indirect) | all |
| `salaries`, `current_salaries` | own | own | all |
| `my_team_salary`: one average, five people or more | none | own direct reports on CDI/CDD | none (reads salaries) |
| `applications` | none | none | all |
| `employee_private`, `app_config` | no view | no view | no view |

Generated SQL passes [nl2sql/guard.py](../nl2sql/guard.py) first: one `SELECT`, known tables, a short list of functions, no
`set_config`, no system table, at most 200 rows. The query is rebuilt from its syntax tree, then runs read-only with a
5 second timeout. A question that needs rows the user may not read is refused, not answered from the few rows they can see.

**Groups of at least five.** For an employee or a manager, [nl2sql/groups.py](../nl2sql/groups.py) adds
`HAVING chatbot.enough_people(COUNT(DISTINCT employee_id))` to every total about people, so a join that repeats people does
not help. Smaller groups are left out and the answer says that the limit exists. Forms that would hide the group size
(`CASE` or `FILTER` in a total, window functions, totals in a subquery, `UNION`) are refused. Lists of the directory are not
statistics and stay available.

## Text-to-SQL: what exists from the Datrics method

| Stage | State |
|---|---|
| Table documents from `data_dictionary.md` | partly: one compact description per table; no entities, no voting |
| Examples | partly: the 18 seed examples and 5 of ours, one embedding each; no N/E/M/V/O extraction, no paraphrases |
| Business rules | yes: `nl2sql/rules.json` gives the SQL form of the rules, written by hand from `business_rules.md` |
| Retrieval | partly: closest examples by embedding, rules by embedding and keywords; no calibrated thresholds, no reranker |
| Table selection | partly: each table has its own bilingual description (`nl2sql/table_topics.json`), searched by embedding and keywords and merged with the tables of the examples and rules. The table that names a group ("par site", "by country") is always given; no refinement by the model |
| Example-driven and documentation-driven modes | missing: one prompt with both |
| Validation, execution, correction | yes: also refuses a name or a period that the question does not give; one correction attempt with the error message |

**Mistakes repaired in code.** The small model repeats a few mistakes, so the query is corrected before it is checked
([guard.py](../nl2sql/guard.py), [filters.py](../nl2sql/filters.py)). Nothing is repaired when the meaning is in doubt: the second attempt gets the reason.

- "chez MedNumTrust" becomes "dans l'entreprise" in the question for the model, which took the name for a person.
- `performance_reviews.site_id` or `departments.site_id` do not exist: the site of the person is used, with the missing join.
- "Combien de personnes embauchées en 2025" also counts those who left since: the filter on active employees is removed.
- A filter on the contract, the work mode, the recruitment stage, the gender, the reason of a departure or the managers is
  removed when no word of the question or of a learned definition asks for it. The rule of pay statistics (CDI and CDD) stays.
- `departments.name = 'Paris'` is refused with the place of the value (`sites.city`): the answer would be a false zero.
- A question that counts people needs `COUNT` or `SUM`, and a name in a filter must be a whole word of the question.
- A reply that never ends is cut after 260 tokens and gets the second attempt. Twice in a row, it is an error, not an answer.

## Hybrid search

BM25 ([tools/keyword_search.py](../tools/keyword_search.py)) ranks the same passages as the vector search, read in the same
query under the same access rules. The two rankings are merged by reciprocal rank fusion (k = 60) on the chunk id.
`SEARCH_MODE=vector` in `.env` goes back to vector search alone.

On our 30 labelled questions (retrieval only, not answer quality):

| Mode | Recall@5 | MRR@5 | Right passage first | Median time |
|---|---|---|---|---|
| vector | 1.000 | 0.950 | 27/30 | 65 ms |
| hybrid | 1.000 | 0.967 | 28/30 | 67 ms |

Two questions improved and one got worse ("How long do I keep my health cover after leaving the company?", from first to
second). This gain is small for 30 questions. There is no reranker.

Most documents are in French. An English question is also searched in its French translation and the two rankings are
merged. Before this, "How many days of leave do I get for the birth of my child?" found two unrelated English pages first.

## Memory and feedback

The account `chat_memory` can write in the schema `memory` only. Row-level security uses the employee id, so a second user
with the same `session_id` sees nothing of the first one.

- **Conversation**: the previous question of the session.
- **Preference**: "Réponds-moi toujours en anglais" is stored per employee and kept in new sessions. Only a request to the
  assistant counts: "Are company policies always available in English?" changes nothing.
- **Feedback**: `POST /feedback` accepts only a message of the same user and session. The correction is untrusted text.
  - A definition (`« X » est …`) sent by HR is learned and used in later questions: status `learned`.
    It is also copied to a note in `hr_brain/40-validated-feedback/`, one file per word (`brain_notes.py`). A new definition
    is added below the old one. The copy goes one way: the assistant reads PostgreSQL, so editing a note changes nothing.
    If the vault is missing, the feedback is still saved. `OBSIDIAN_ENABLED=false` turns the copy off.
    The word is recognised in the singular, the plural and the feminine, and a word can be defined by another one.
    [definitions.py](../nl2sql/definitions.py) turns the dates and "toujours en poste" of the definition into exact SQL
    conditions and puts them in the generated query, whatever the model wrote. A place, a contract or a grade of the
    definition must be in the query, otherwise it is refused. The answer repeats the definition that was applied.
    The words of the business rules (salarié, cadre, effectif, CDI...) cannot get another meaning.
  - A definition sent by someone else waits for a human: `pending`. There is no screen to approve it yet.
  - Anything else is stored and never used: `rejected`. That includes text about access, roles, salaries or secrets.

## Speed

Measured per step on the 43 development questions (`DEBUG=true`):

- Writing SQL is the slowest step: 4 to 7 s a call, half for reading the 1,100 tokens of schema, rules and examples and
  half for writing the query. Reading passages and writing an answer takes 2.5 s, choosing a route 0.5 s, the sentence
  for a query result 1.5 s, a search 0.15 s.
- Removed calls: "Et pour 2026 ?" needs no model (27 s before, 0.1 s now). Neither does a remote-work question in French.
  In English the policy sentence is translated once and kept (it is the same text for everyone, nothing personal is kept).
  A useless `GROUP BY` is dropped instead of asking for a second query.
- Cold start: the first answer took 7.8 s when the models were not in memory. The service now loads both models when it
  starts and Ollama keeps them for 15 minutes (`MODEL_KEEP_ALIVE`): 4.9 s.
- After several test suites in a row, the same code and the same questions were about three times
  slower (probably heat and little free memory: this laptop has no fan). Let it rest before a demonstration or a measure.

## Results (19 and 20 December 2026, MacBook Air M3, 8 GB)

Official script `eval/evaluate.py` on the 43 public development questions, real service on port 8000:

| Run | Score | Note |
|---|---|---|
| before the sprint fixes | 73.78 | 19:54 |
| `results/one_hour_01` | 95.00 | 20:11 |
| `results/one_hour_02` | 91.82 | 20:19 |
| `results/one_hour_03` | 93.07 | 20:27 |
| `results/one_hour_04` | 98.43 | 20:34, end of the first sprint (96.88 when Codex ran the same code) |
| `results/repair_20261219_225628` | 90.13 | during the repair sprint: a longer routing prompt broke three questions |
| `results/repair_20261219_230634` | 97.25 | prompt restored, rules in code instead |
| `results/repair_20261219_231417` | 99.07 | end of the repair sprint (97.68 when Codex ran the same code: only the speed differs) |
| `results/ai_retest_20261220_000427` | 98.68 | follow-ups and remote work fixed, p50 4.7 s, p95 11.7 s |
| `results/ai_retest_20261220_001719` | 95.57 | same answers, machine about three times slower, p95 25.4 s |
| `results/ai_retest_20261220_003153` | 99.04 | final code on a rested machine, p50 5.3 s, p95 10.1 s |

These questions were visible while the code was written, and several fixes came from them, so the score is optimistic.

Codex's 36 independent tests (not in this repository): 22 passed before the repair sprint in Codex's run and 21 in ours,
36 passed after it, in three runs out of three. They were known during the repair, so they are no longer an independent
measure either. The twelve questions of the first sprint gave 7/12 when they were new, 9/12 after that sprint and
12/12 now. New questions still show errors, see below.

`scripts/check_conversations.py` (follow-ups, remote work from abroad, weekly schedules): 16/35 before these fixes, 41/41
after them, with six more messages. On twenty new messages written afterwards, sixteen were right. "Est-ce que je peux
travailler à distance depuis la Grèce ?" and its follow-up were not understood (fixed), "Is it OK to work remotely every
Tuesday?" gets a request for details, and the salary of a past year was not found (see below).

`scripts/check_decisions.py` (final fixes, 01:00): 8/24 on the remote-work questions before the fixes, 66/66 on all groups
after them. The other suites still pass (24 + 12 external tests, 77, 87, 41 and 23 cases). The official script was run on
the 15 document questions only: same points as the 99.04 run or better, none lost. **The 43 questions were not run again
on this code**, so 99.04 is the score of the version before it.

The `results/` folder is ignored by git.

## Limitations

- The 3B model is sensitive to small prompt changes: the same question can work in one version and fail in the next.
  When no valid query comes out, the assistant says it has no reliable answer.
- A generated query can be valid and still wrong. The meaning is checked for one kind of question only: who earns more or
  less than an amount must compare the current base salary, not the limits of the grade. Elsewhere only names, periods and
  numbers are checked.
- The salary on a past date works for the person asking. For HR, "Quel était le salaire de X en 2024 ?" still uses a
  generated query, and so does a question about two years at once.
- The evidence check works on numbers, units, exceptions and the name of the benefit. Another wrong sentence without any
  number can pass.
- The assistant prefers silence: without a proven answer it says it cannot find it.
- The remote-work rules cover a country, the length of the stays and the days of a week. "Two trips of 6 days" counts as 6
  days, and stays with dates are compared one by one because they may overlap. The rules do not check the probation period, the first month
  or the number of days already used abroad: the answer says that the other conditions and the manager's approval remain.
  `countries.py` does not have every country of the world. A city ("from Madrid") is reported as unknown, with the rule.
- Groups: hiding a department of four does not stop someone from subtracting the others from the total. The staff directory
  already lists the members of each department, so nothing confidential is revealed this way.
- Not built: reranker, monitoring dashboard, screen to approve pending corrections, one-command Docker start.

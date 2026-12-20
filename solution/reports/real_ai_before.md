# Real AI scenarios

Through `POST /chat` with the real models, without a stub (`scripts/check_real_scenarios.py`).

| Measure | Value |
|---|---|
| answers measured | 29 |
| http success rate | 0.9655 |
| valid json rate | 1.0 |
| latency p50 ms | 2751 |
| latency p95 ms | 14263 |
| latency max ms | 14616 |
| checks passed | 18 |
| checks | 24 |
| container memory mb | {'osiris-aitest-agents-1': 78.0, 'osiris-aitest-web-1': 87.0, 'osiris-aitest-db-1': 76.1} |
| container cpu percent | {'osiris-aitest-agents-1': 69.88, 'osiris-aitest-web-1': 76.97, 'osiris-aitest-db-1': 138.47} |
| model memory mb | {'qwen3-embedding:0.6b': 1323, 'qwen2.5:3b': 2128} |

| Scenario | Check | Result | Detail |
|---|---|---|---|
| normal | policy amount with its source | PASS | 3.1s |
| normal | count from the database | PASS | 7.9s |
| normal | English question, English answer | PASS |  |
| complex | join, group and ranking | PASS | 6.1s |
| complex | join, period and group | FAIL | 6.2s |
| complex | rule applied to the asker's own profile | FAIL | 4.3s |
| ambiguous | asks which team or person | PASS |  |
| unsupported | no invented answer, no source | PASS |  |
| missing evidence | says it does not know | PASS | 4.0s |
| missing evidence | says it does not know | PASS | 1.7s |
| empty or invalid | empty message | FAIL | 200 |
| empty or invalid | blank message | FAIL | 200 |
| empty or invalid | message is a number | PASS | 400 |
| empty or invalid | no user | PASS | 400 |
| empty or invalid | unknown role | FAIL | 200 |
| empty or invalid | employee_id is text | PASS | 400 |
| empty or invalid | body is not JSON | PASS | 400 |
| long | over the limit is refused | PASS | 400 |
| long | 4260 characters before the question: a valid reply | FAIL | 3.8s |
| parallel | 8 requests at once, all answered | PASS | slowest 14.6s |
| parallel | each person gets their own balance | PASS |  |
| repeated | policy: 5 identical questions, the same figures | PASS | 1 different |
| repeated | database: 5 identical questions, the same figures | PASS | 1 different |
| format | every reply follows the official schema | PASS |  |

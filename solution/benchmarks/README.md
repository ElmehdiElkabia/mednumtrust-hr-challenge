# benchmarks/

Our own evaluation sets, runners and result summaries (later milestones).

- The official harness stays in `../eval/` and is never modified. Run it with
  `python3 eval/evaluate.py --base-url http://localhost:8000` once `web` exists.
- Raw run outputs (`benchmarks/**/runs/`) are git-ignored: they may contain
  answers that include employee data.
- No benchmark question may be hardcoded in the application.

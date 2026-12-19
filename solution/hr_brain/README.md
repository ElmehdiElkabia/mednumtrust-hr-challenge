# HR Brain

Project knowledge vault for the OSIRIS HR agent. It is a knowledge-authoring interface: notes are written and reviewed here, in Markdown with wikilinks.

## Folders

| Folder | Purpose | Index |
|---|---|---|
| `00-inbox/` | Raw captures awaiting review | [[Inbox]] |
| `10-policies/` | Reviewed policy notes | [[Policies]] |
| `20-business-rules/` | Reviewed business rules | [[Business rules]] |
| `30-knowledge/` | Reference notes and glossary | [[Knowledge]] |
| `40-validated-feedback/` | Human-validated corrections | [[Validated feedback]] |
| `50-sql-examples/` | Reviewed question and SQL examples | [[SQL examples]] |
| `90-archive/` | Superseded or inactive notes | [[Archive]] |
| `99-templates/` | Note templates | [[Templates]] |

## Note lifecycle

inbox, then review, then target folder, then archive when superseded.
Set `status: draft` until `reviewed_by` and `reviewed_on` are filled in.

## Rules

- This vault is separate from the personal `~/brain` vault.
- Never store confidential employee information (salaries of named people, NIR, IBAN, addresses, phone numbers, personal e-mails, medical information) or secrets.
- PostgreSQL will become the persistent source of truth in a later phase.
- No synchronization exists yet.

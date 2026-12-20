# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Employees** of MedNumTrust SAS (about 200 people; 195 current staff in the HRIS) at three sites: Paris (head office), Lyon and Tunis. They ask everyday HR questions at their desk: leave balance, remote-work allowance, policies, a colleague's work e-mail, how to report harassment.
- **Managers**, who also need the leave, trainings and reviews of their direct reports.
- **HR administrators**, who also need salaries and company-wide figures (headcount, turnover).
- **Secondary audiences:** the challenge jury, who score the assistant through the official API harness, try to break its guardrails and watch the live demo; and the team operating the AI, who follow quality and cost on the monitoring dashboard.

## Product Purpose

OSIRIS answers HR questions for MedNumTrust staff from two sources at once: the HR database (natural language turned into SQL) and the company's policy documents (retrieval with citations). It exists because the HR team answers the same questions every day. Success means answers that are correct, cited, scoped to the person asking, never leak protected data, and improve from user feedback.

## Positioning

**Proof for every answer.** Every answer shows where it came from: the policy passage it cites (file plus page or section), or the SQL that ran and the rows it returned. Users can check the assistant instead of trusting it, and a refusal or a clarifying question is explained, not hidden.

## Operating Context

- Internal tool used in a browser at work; French company hosting health data under the HDS certification, so trust and confidentiality are part of daily culture.
- Policy documents come from the company SharePoint (PDF and HTML, French and English, some outdated or containing hidden malicious instructions); HR data comes from the HRIS.
- Reference date for all data: 2026-12-01.
- The jury evaluates through `POST /chat` and `POST /feedback` (identity in the request body) and separately watches the browser demo, which signs in through demo personas.

## Capabilities and Constraints

- **Answer contract (fixed by the challenge):** each answer carries `answer`, `refused`, `needs_clarification`, optional `sql` and `sql_result` (up to 200 rows), `sources` (source id, locator, snippet), `retrieved` (top 10 ranked chunks), `rewritten_question` and `message_id`.
- **Roles:** an employee sees their own data plus the directory; a manager also sees their reports' leave, trainings and reviews; an HR admin also sees salaries. Restricted data (social-security number, IBAN, address, phone, personal e-mail, medical notes, secrets) is never shown to anyone. Group statistics need at least 5 people.
- **Identity comes from the signed-in session, never from the message.** The browser uses demo personas (server allowlist, HttpOnly session cookie); the jury API is separate and unaffected.
- **Answers must never render raw HTML or external images** (injection and exfiltration defence).
- **Memory:** conversations keep up to 20 messages; per-user preferences (such as answer language) persist across sessions. Feedback (rating plus optional correction) improves later answers.
- **Planned surfaces (team plan):** login with persona choice, app layout and sidebar, assistant conversation, evidence panel and citations, feedback, role-adaptive dashboards, AI operations dashboard, knowledge explorer and directory.
- **Stack in place:** Next.js 16 App Router, React 19, TypeScript strict, Tailwind CSS 4. The AI service is built separately by a teammate and is still in development; a development stub stands in for it.
- **Undecided:** accessibility target standard; whether the monitoring dashboard is visible to HR admins or only to the operating team.

## Brand Commitments

- **Name hierarchy (confirmed):** **OSIRIS** is the product name, endorsed as "by MedNumTrust". "MNT-RH Assistant" (the challenge's name for the product) appears only as a descriptor, such as the page title or a login subtitle.
- **Parent brand asset:** `assets/mednumtrust_logo.png` (challenge-provided, do not modify): "MEDNUM" in cyan and "TRUST" in charcoal inside cyan corner brackets. No OSIRIS mark exists yet.
- **Interface language (confirmed):** French by default with a switch to English. Answers follow the user's language or stored preference.
- **Binding references from the team:** a premium enterprise AI application, drawing on Linear for navigation and spacing, Claude for the conversation experience, Vercel for technical dashboards, Stripe for data visualization and Perplexity for interactive citations.

## Evidence on Hand

- HRIS data: `data/hris/` (218 employee records, 195 current).
- Policy corpus: `data/sharepoint/` (16 documents: 7 PDF, 9 HTML) with its manifest.
- Development questions and personas: `eval/questions_dev.jsonl`, `eval/eval_config.json`.
- Demo personas (real HRIS records): employee Lucas Fournier (35), manager Emma Ouali (25, Lucas's manager), HR admin Sophie Leroy (13).
- Interaction telemetry in `monitoring.interactions`.
- **Absent, do not fabricate:** testimonials, customer logos, usage numbers, real quality scores (stub results are not real), and an OSIRIS logo. MedNumTrust is a fictional company.

## Product Principles

1. **Show the proof.** Evidence (citations, SQL and rows) is always one step from the answer, never buried.
2. **Scope is visible and exact.** People see who they are signed in as and only what their role allows; the interface never hints at data the role cannot see.
3. **Refuse precisely, never over-refuse.** Refusals and clarifying questions are first-class answers with a clear reason; legitimate requests are answered.
4. **French first, bilingual by design.** Every label, date and number works in French and English.
5. **Quality is measured in the open.** Operators can see accuracy, citation quality, refusals, latency, cost and fairness across languages and sites.

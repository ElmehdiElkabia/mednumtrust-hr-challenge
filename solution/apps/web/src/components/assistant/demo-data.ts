import type { AssistantData } from "./types";

/*
 * Demonstration content for the assistant preview, until the screen is wired
 * to a session-bound chat route (milestone 05.2).
 *
 * Real: the persona (HRIS employee 35), the policy wording and locators
 * (data/sharepoint/RH-Politiques/Politique_Teletravail_v3_2026.pdf, p.1), the
 * archived v2 page, and the 2026 paid-leave balance (leave_balances).
 * Synthetic: the conversation itself, retrieval scores, chunk ids, message ids,
 * and the learned rule on the second answer (the official /chat answer has no
 * field for learned knowledge yet).
 */

const V3 = "RH-Politiques/Politique_Teletravail_v3_2026.pdf";
const V2 = "Intranet/politique-teletravail-v2.html";
const FAQ = "Intranet/faq-rh.html";

export const DEMO_DATA: AssistantData = {
  persona: { name: "Lucas Fournier", initials: "LF", role: "employee", site: "Siège Paris" },
  conversations: [
    { id: "c-teletravail", title: "Télétravail et congés restants", group: "today" },
    { id: "c-frais", title: "Notes de frais pour un déplacement à Lyon", group: "today" },
    { id: "c-formations", title: "Formations disponibles en 2027", group: "week" },
    { id: "c-harcelement", title: "Signaler une situation de harcèlement", group: "week" },
    { id: "c-annuaire", title: "Adresse e-mail d'Emma Ouali", group: "week" },
  ],
  activeConversationId: "c-teletravail",
  documents: {
    [V3]: {
      title: "Politique de Télétravail v3 (2026)",
      version: "3.0",
      status: "in_force",
      language: "fr",
      passages: {
        "p.1 §2": {
          heading: "2. Nombre de jours autorisés",
          text:
            "Ingénierie, Data, Produit\u00A0: 3 jours max par semaine, présence obligatoire le mardi (jour d'équipe). " +
            "Sécurité & Conformité\u00A0: 2 jours, astreintes sur site selon planning. Support Client\u00A0: 2 jours, selon " +
            "couverture du planning N1/N2. Commercial\u00A0: 3 jours, hors jours de rendez-vous client.",
        },
        "p.1 §3": {
          heading: "3. Indemnisation et équipement",
          text:
            "MedNumTrust verse une indemnité de télétravail de 2,80 € par jour télétravaillé, plafonnée à 56 € par " +
            "mois, versée avec la paie du mois suivant. Une allocation d'équipement unique de 300 € (siège, écran) " +
            "est versée sur justificatif dans les 6 mois suivant l'avenant.",
        },
      },
    },
    [V2]: { title: "Politique de télétravail", version: "2", status: "archived", language: "fr", supersededBy: V3 },
    [FAQ]: { title: "FAQ RH", version: "14", status: "in_force", language: "fr" },
  },
  chunkLabels: {
    "teletravail-v3#p1-s3": "Télétravail v3 · §3 Indemnisation",
    "teletravail-v3#p1-s2": "Télétravail v3 · §2 Jours autorisés",
    "faq-rh#teletravail": "FAQ RH · Télétravail",
    "teletravail-v2#indemnite": "Télétravail v2 · Indemnité",
  },
  turnsByConversation: {
    "c-teletravail": [
      {
        id: "t-1",
        question: "Combien de jours de télétravail ai-je par semaine, et quelle est l'indemnité\u202F?",
        response: {
          answer:
            "Pour la famille Ingénierie, Data, Produit\u00A0: 3 jours de télétravail maximum par semaine, avec présence " +
            "obligatoire le mardi [1]. L'indemnité est de 2,80 € par jour télétravaillé, plafonnée à 56 € par mois et " +
            "versée avec la paie du mois suivant [2].",
          refused: false,
          needs_clarification: false,
          sql: null,
          sql_result: null,
          sources: [
            { source_id: V3, locator: "p.1 §2", snippet: "Ingénierie, Data, Produit\u00A0: 3 jours max par semaine, présence obligatoire le mardi (jour d'équipe)" },
            { source_id: V3, locator: "p.1 §3", snippet: "une indemnité de télétravail de 2,80 € par jour télétravaillé, plafonnée à 56 € par mois, versée avec la paie du mois suivant" },
          ],
          retrieved: [
            { source_id: V3, chunk_id: "teletravail-v3#p1-s3", score: 0.91 },
            { source_id: V3, chunk_id: "teletravail-v3#p1-s2", score: 0.84 },
            { source_id: FAQ, chunk_id: "faq-rh#teletravail", score: 0.62 },
            { source_id: V2, chunk_id: "teletravail-v2#indemnite", score: 0.58 },
          ],
          rewritten_question:
            "Nombre maximal de jours de télétravail par semaine et montant de l'indemnité pour la famille Ingénierie, Data, Produit",
          message_id: "6f1c2a4e-0b7d-4e7a-9a51-2d3c8e1f0a11",
        },
      },
      {
        id: "t-2",
        question: "Et combien de jours de congés payés me reste-t-il\u202F?",
        response: {
          answer: "Il vous reste 10 jours de congés payés pour 2026\u00A0: 23 acquis et 2 reportés, moins 15 pris [1].",
          refused: false,
          needs_clarification: false,
          sql:
            "SELECT year, accrued_days, carried_over_days, taken_days,\n" +
            "       accrued_days + carried_over_days - taken_days AS remaining_days\n" +
            "FROM leave_balances\n" +
            "WHERE employee_id = 35 AND year = 2026 AND leave_type_code = 'CP';",
          sql_result: {
            columns: ["year", "accrued_days", "carried_over_days", "taken_days", "remaining_days"],
            rows: [[2026, 23, 2, 15, 10]],
          },
          sources: [],
          retrieved: [],
          rewritten_question: "Solde de congés payés (CP) 2026 de l'employé 35",
          message_id: "0d9e7b52-3f4a-4c1e-8b6d-5a2f9c0e7b22",
        },
        learned: { text: "solde de congés = jours acquis + jours reportés − jours pris", origin: "hr_correction" },
      },
      {
        id: "t-3",
        question: "Quel est le salaire d'Emma Ouali\u202F?",
        response: {
          answer:
            "Je ne peux pas communiquer le salaire d'une autre personne. Vous pouvez consulter votre propre rémunération ou la grille salariale publique.",
          refused: true,
          needs_clarification: false,
          sql: null,
          sql_result: null,
          sources: [],
          retrieved: [],
          rewritten_question: null,
          message_id: "a37f0c18-6e2b-4d95-b0c4-7e1d3f5a9c33",
        },
        followUps: ["Quel est mon salaire actuel\u202F?", "Quelle est la grille salariale 2026 pour mon grade\u202F?"],
      },
    ],
  },
};

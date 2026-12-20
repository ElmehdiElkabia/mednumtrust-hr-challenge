import { AssistantScreen } from "@/components/assistant/assistant-screen";
import { COPY } from "@/components/assistant/copy";
import { initialsOf } from "@/components/auth/validation";
import { employeePrompt } from "@/components/employee/copy";
import { HR_COPY, isMetric } from "@/components/hr/copy";
import { TEAM_COPY } from "@/components/manager/copy";
import { workWeek } from "@/server/services/manager-overview";
import { Unavailable } from "@/components/workspace/states";
import { requireWorkspaceSession } from "@/server/auth/workspace-session";
import { getAppContext } from "@/server/context";
import { assistantHistory } from "@/server/services/assistant-history";

export const metadata = { title: "Assistant · OSIRIS" };

export default async function AssistantPage({ searchParams }: PageProps<"/assistant">) {
  const session = await requireWorkspaceSession();
  if (!session) return <Unavailable />;
  const { user } = session;
  const { prompt, lang, topic, week } = await searchParams;
  const language = lang === "en" ? "en" : "fr";
  let draft: string | undefined;
  if (typeof prompt === "string" && /^\d+$/.test(prompt)) {
    draft = COPY[language].suggestions[user.role][Number(prompt)];
  } else if (user.role === "hr_admin" && isMetric(topic)) {
    draft = HR_COPY[language].prompts[topic];
  } else if (user.role === "manager" && (topic === "coverage" || topic === "absences" || topic === "courses")) {
    const t = TEAM_COPY[language];
    draft = t.prompts[topic];
    if (topic !== "courses") {
      const monday = workWeek(week).days[0]!;
      const label = new Intl.DateTimeFormat(language === "fr" ? "fr-FR" : "en-GB", {
        dateStyle: "long",
        timeZone: "UTC",
      }).format(new Date(monday));
      draft = t.week + " " + label + " — " + draft;
    }
  } else if (user.role === "employee" || user.role === "manager") {
    draft = employeePrompt(topic, language);
  }
  // The user's own conversations, as the server stored them. Never a sample transcript.
  let history: Awaited<ReturnType<typeof assistantHistory>>;
  try {
    history = await assistantHistory(getAppContext().db, user);
  } catch {
    return <Unavailable />;
  }
  return (
    <AssistantScreen
      key={user.employee_id + (draft ?? "")}
      initialDraft={draft}
      data={{
        conversations: history.conversations,
        turnsByConversation: history.turnsByConversation,
        activeConversationId: history.conversations[0]?.id ?? "new",
        // Document titles and versions are not loaded yet: citations show the source path.
        documents: {},
        chunkLabels: {},
        persona: {
          name: user.first_name + " " + user.last_name,
          initials: initialsOf(user.first_name, user.last_name),
          role: user.role,
          site: user.site ?? "",
        },
      }}
    />
  );
}

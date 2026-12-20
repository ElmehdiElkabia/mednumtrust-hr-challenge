import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AssistantScreen } from "@/components/assistant/assistant-screen";
import { DEMO_DATA } from "@/components/assistant/demo-data";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Assistant · OSIRIS" };

/**
 * Assistant preview with demonstration content, shown only when demo mode is
 * on. It reads the flag directly so the page renders without the database
 * configuration. The session-bound version (milestone 05.2) replaces the demo
 * content with the signed-in persona and live answers.
 */
export default function AssistantPage() {
  if (process.env.OSIRIS_DEMO_MODE !== "true") notFound();
  return <AssistantScreen data={DEMO_DATA} />;
}

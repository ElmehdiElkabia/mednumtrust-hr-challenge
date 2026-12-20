import { redirect } from "next/navigation";

// The workspace checks the session and sends visitors without one to /login.
// The official API stays at POST /chat and POST /feedback.
export default function Home() {
  redirect("/overview");
}

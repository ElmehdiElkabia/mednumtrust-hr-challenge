// Minimal foundation page. The real interface (milestones 08-11) will live at
// /assistant; /chat and /feedback are reserved for the official API.
export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-6 px-6">
      <p className="text-sm font-medium tracking-widest text-neutral-500 uppercase">Team OSIRIS</p>
      <h1 className="text-3xl font-semibold">MNT-RH Assistant</h1>
      <p className="text-neutral-600 dark:text-neutral-400">
        Application foundation is running. The assistant interface is not built yet.
      </p>
      <ul className="list-inside list-disc text-sm text-neutral-600 dark:text-neutral-400">
        <li>
          Official API: <code>POST /chat</code>, <code>POST /feedback</code>
        </li>
        <li>
          Status: <a className="underline" href="/api/health">/api/health</a> ·{" "}
          <a className="underline" href="/api/ready">/api/ready</a>
        </li>
      </ul>
    </main>
  );
}

import { SupportAgentConsole } from "./support-agent/support-agent-console";

export default function HomePage() {
  if (process.env.NODE_ENV === "production") {
    return (
      <main className="accessNotice">
        <section>
          <p>SUPPORT AGENT</p>
          <h1>Production access is not configured</h1>
          <p>
            Add an authentication and authorization layer before enabling this
            support console in production.
          </p>
        </section>
      </main>
    );
  }

  return <SupportAgentConsole demoMode role="admin" />;
}

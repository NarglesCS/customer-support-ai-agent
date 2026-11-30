import { AccessNotice } from "./components/access-notice";
import { SignInForm } from "./auth/sign-in-form";
import { SupportAgentConsole } from "./support-agent/support-agent-console";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export default async function HomePage() {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error && error.name !== "AuthSessionMissingError") {
    console.error("Could not verify the Fairwind session:", error.name);
    return (
      <AccessNotice>
        <p>FAIRWIND SUPPORT</p>
        <h1>Sign-in could not be verified</h1>
        <p>Please refresh the page or try again later.</p>
      </AccessNotice>
    );
  }

  if (typeof data?.claims?.sub !== "string") return <SignInForm />;
  return <SupportAgentConsole />;
}

import "server-only";

import agentProfiles from "../agent-profiles.js";
import workspaceCrm from "./workspace-crm.js";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const { createWorkspaceCrmTools } = workspaceCrm;

type Simulation =
  | "none"
  | "tool_failure"
  | "llm_timeout"
  | "llm_rate_limit";
type SupportAgentProfile = ReturnType<
  typeof agentProfiles.createSupportAgentProfile
>;
type SupabaseServerClient = Awaited<
  ReturnType<typeof createSupabaseServerClient>
>;

export function createSupportAgentTools(
  simulation: Simulation,
  profiles: SupportAgentProfile[],
  supabase: SupabaseServerClient,
) {
  const findProfile = (customerId: string) =>
    profiles.find((profile) => profile.id === customerId) ?? null;
  const crmTools = createWorkspaceCrmTools({ supabase, profiles });

  return {
    async verifyIdentity(customerId: string) {
      const customer = findProfile(customerId);
      if (!customer) return { verified: false };
      return {
        verified: customer.verified,
        displayName: customer.displayName,
        businessName: customer.businessName,
        workspaceRole: customer.workspaceRole,
        source: "authenticated",
      };
    },
    async getSubscriptionTier(customerId: string) {
      if (simulation === "tool_failure") {
        throw Object.assign(new Error("Simulated tool failure."), {
          code: "simulated_tool_failure",
        });
      }
      const customer = findProfile(customerId);
      if (!customer?.verified || !customer.tier) {
        throw Object.assign(new Error("Sample tier is unavailable."), {
          code: "tier_unavailable",
        });
      }
      return {
        tier: customer.tier,
        status: customer.subscriptionStatus,
        seatLimit: customer.seatLimit,
        addOns: customer.addOns,
        source: "authenticated",
      };
    },
    async getContractStatus(customerId: string) {
      const customer = findProfile(customerId);
      if (!customer?.verified) {
        throw Object.assign(
          new Error("The authenticated membership is unavailable."),
          { code: "contract_unavailable" },
        );
      }
      return {
        status: "active",
        renewalDate: null,
        source: "simulation",
      };
    },
    async simulateAction(customerId: string, actionType: string) {
      if (actionType !== "plan_change_request") {
        throw Object.assign(
          new Error("This account action requires human review."),
          { code: "human_review_required" },
        );
      }
      const customer = findProfile(customerId);
      if (!customer?.verified || customer.workspaceRole !== "owner") {
        throw Object.assign(
          new Error("A verified workspace owner is required."),
          { code: "owner_required" },
        );
      }
      return {
        label: "plan change",
        reference: `SIM-${customerId.slice(-6).toUpperCase()}-${Date.now()
          .toString(36)
          .toUpperCase()}`,
      };
    },
    async searchWorkspaceProjects(
      customerId: string,
      searchQuery: string,
      options?: { signal?: AbortSignal },
    ) {
      if (simulation === "tool_failure") {
        throw Object.assign(new Error("Simulated tool failure."), {
          code: "simulated_tool_failure",
        });
      }
      return crmTools.searchWorkspaceProjects(
        customerId,
        searchQuery,
        options,
      );
    },
    async searchWorkspaceLeads(
      customerId: string,
      searchQuery: string,
      options?: { signal?: AbortSignal },
    ) {
      if (simulation === "tool_failure") {
        throw Object.assign(new Error("Simulated tool failure."), {
          code: "simulated_tool_failure",
        });
      }
      return crmTools.searchWorkspaceLeads(
        customerId,
        searchQuery,
        options,
      );
    },
  };
}

export type WorkspaceMembershipRecord = {
  workspace_id: string;
  role: string;
};

export type WorkspaceSubscriptionRecord = {
  plan_tier: string | null;
  status: string | null;
  seat_limit: number | null;
  add_ons: string[] | null;
};

export type SupportAgentProfile = {
  id: string;
  displayName: string;
  businessName: string;
  tier: string | null;
  subscriptionStatus: string | null;
  seatLimit: number | null;
  addOns: string[];
  verified: boolean;
  workspaceRole: string;
  source: "authenticated";
  workspaceId: string;
};

export type PublicSupportAgentProfile = Pick<
  SupportAgentProfile,
  | "id"
  | "displayName"
  | "businessName"
  | "tier"
  | "subscriptionStatus"
  | "seatLimit"
  | "addOns"
>;

declare const agentProfiles: {
  createSupportAgentProfile: (
    userId: string,
    membership: WorkspaceMembershipRecord,
    subscription: WorkspaceSubscriptionRecord | null,
    index: number,
  ) => SupportAgentProfile;
  createSupportAgentProfileId: (userId: string, workspaceId: string) => string;
  toPublicSupportAgentProfile: (
    profile: SupportAgentProfile,
  ) => PublicSupportAgentProfile;
};

export default agentProfiles;

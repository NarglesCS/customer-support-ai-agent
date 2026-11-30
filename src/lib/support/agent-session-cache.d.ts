type SupportAgentSubscriptionSnapshot = {
  plan_tier: string | null;
  status: string | null;
  seat_limit: number | null;
  add_ons: string[] | null;
};

type SupportAgentContractSnapshot = {
  status: string;
  renewal_date: string | null;
};

type SupportAgentSessionSnapshot = {
  subscription: SupportAgentSubscriptionSnapshot | null;
  contract: SupportAgentContractSnapshot | null;
};

declare function getSupportAgentSessionSnapshot(
  userId: string,
  sessionId: string | null,
  workspaceId: string,
  now?: number,
): SupportAgentSessionSnapshot | null;

declare function setSupportAgentSessionSnapshot(
  userId: string,
  sessionId: string | null,
  workspaceId: string,
  snapshot: SupportAgentSessionSnapshot,
  now?: number,
): void;

declare function clearSupportAgentSessionSnapshots(
  userId: string,
  sessionId: string | null,
): void;

declare const agentSessionCache: {
  clearSupportAgentSessionSnapshots: typeof clearSupportAgentSessionSnapshots;
  getSupportAgentSessionSnapshot: typeof getSupportAgentSessionSnapshot;
  setSupportAgentSessionSnapshot: typeof setSupportAgentSessionSnapshot;
};
export = agentSessionCache;

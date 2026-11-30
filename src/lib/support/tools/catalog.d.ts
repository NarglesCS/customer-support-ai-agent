type SupportAgentToolName =
  | "search_support_docs"
  | "read_workspace_subscription"
  | "check_contract_status"
  | "prepare_simulated_action"
  | "search_workspace_projects"
  | "search_workspace_leads";
type SupportAgentIntentRoute =
  | "workspace_data"
  | "workspace_write"
  | "account_data"
  | "account_action"
  | "support_guidance"
  | "general"
  | "other"
  | "out_of_scope";

declare const agentToolCatalog: {
  SUPPORT_AGENT_TOOL_CATALOG: ReadonlyArray<{
    readonly name: SupportAgentToolName;
    readonly description: string;
    readonly routes: ReadonlyArray<SupportAgentIntentRoute>;
  }>;
  SUPPORT_AGENT_INTENT_ROUTES: ReadonlyArray<SupportAgentIntentRoute>;
  INTENT_ROUTE_TOOL_ALLOWLIST: Record<
    SupportAgentIntentRoute,
    ReadonlySet<SupportAgentToolName>
  >;
};

export = agentToolCatalog;

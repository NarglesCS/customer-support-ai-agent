"use strict";

const SUPPORT_AGENT_TOOL_CATALOG = Object.freeze([
  Object.freeze({
    name: "search_support_docs",
    description:
      "Search approved Fairwind customer-facing product, setup, and policy documentation using the query.",
    routes: Object.freeze(["account_data", "account_action", "support_guidance"]),
  }),
  Object.freeze({
    name: "read_workspace_subscription",
    description:
      "Read the authenticated current workspace's cached subscription details. Use only for a workspace-specific subscription or billing-data question.",
    routes: Object.freeze(["account_data", "account_action"]),
  }),
  Object.freeze({
    name: "check_contract_status",
    description:
      "Read the current session's simulated contract status. Use only when contract or renewal status is requested.",
    routes: Object.freeze(["account_data", "account_action"]),
  }),
  Object.freeze({
    name: "prepare_simulated_action",
    description:
      "Prepare a non-persistent plan-change simulation. Server-side owner, subscription, contract, and human-review checks remain mandatory.",
    routes: Object.freeze(["account_action"]),
  }),
  Object.freeze({
    name: "search_workspace_projects",
    description:
      "Read projects from the authenticated active workspace using the query. Read-only; results stay private on the server and must not be sent back to Gemini.",
    routes: Object.freeze(["workspace_data"]),
  }),
  Object.freeze({
    name: "search_workspace_leads",
    description:
      "Read leads from the authenticated active workspace using the query. Read-only; results stay private on the server and must not be sent back to Gemini.",
    routes: Object.freeze(["workspace_data"]),
  }),
]);

const SUPPORT_AGENT_INTENT_ROUTES = Object.freeze([
  "workspace_data",
  "workspace_write",
  "account_data",
  "account_action",
  "support_guidance",
  "general",
  "other",
  "out_of_scope",
]);
const INTENT_ROUTE_TOOL_ALLOWLIST = Object.fromEntries(
  SUPPORT_AGENT_INTENT_ROUTES.map((route) => [
    route,
    new Set(
      SUPPORT_AGENT_TOOL_CATALOG
        .filter((tool) => tool.routes.includes(route))
        .map(({ name }) => name),
    ),
  ]),
);

module.exports = {
  INTENT_ROUTE_TOOL_ALLOWLIST,
  SUPPORT_AGENT_TOOL_CATALOG,
  SUPPORT_AGENT_INTENT_ROUTES,
};

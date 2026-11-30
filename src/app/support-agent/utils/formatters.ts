import type {
  AgentMetrics,
  WorkspaceDataResult,
} from "../support-agent-console.types";

export function humanizeWorkspaceValue(value: string | null | undefined) {
  const normalized = value?.replace(/[_-]+/g, " ").trim();
  return normalized
    ? normalized.charAt(0).toUpperCase() + normalized.slice(1)
    : null;
}

export function formatWorkspaceDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(
    /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value,
  );
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(date);
}

export function formatWorkspaceIntro(results: WorkspaceDataResult[]) {
  const summaries = results.map((result) => {
    const label = result.recordType === "projects" ? "project" : "lead";
    if (result.records.length === 0) return `no matching ${label}s`;
    const count =
      result.truncated || result.totalCount > result.records.length
        ? `${result.records.length} of ${result.totalCount}`
        : String(result.totalCount);
    return `${count} ${label}${result.totalCount === 1 ? "" : "s"}`;
  });
  const projectActions = results.some(
    (result) => result.recordType === "projects" && result.records.length > 0,
  )
    ? "Use a project card to summarize, check attention items, get a next-step recommendation, or draft a customer update."
    : "Open a result to explore its details.";
  return `I found ${summaries.join(" and ")} in your workspace. ${projectActions}`;
}

export function formatCost(value: AgentMetrics["estimatedCostUsd"]) {
  if (value === null) return "Not configured";
  return `$${value.toFixed(6)}`;
}

export function formatConfidence(value: number) {
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
}

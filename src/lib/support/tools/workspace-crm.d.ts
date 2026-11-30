type WorkspaceCrmTask = {
  title: string;
  description: string | null;
  dueOn: string | null;
  status: "todo" | "in_progress" | "blocked";
  kind: "activity" | "milestone";
};

type WorkspaceCrmRecord = Record<
  string,
  string | number | null | WorkspaceCrmTask[]
>;

type WorkspaceCrmResult = {
  recordType: "projects" | "leads";
  totalCount: number;
  truncated: boolean;
  records: WorkspaceCrmRecord[];
  source: "authenticated";
};

declare const agentCrm: {
  createWorkspaceCrmTools(input: {
    supabase: unknown;
    profiles: Array<{
      id: string;
      verified: boolean;
      workspaceId: string;
    }>;
  }): {
    searchWorkspaceProjects(
      customerId: string,
      searchQuery: string,
      options?: { signal?: AbortSignal },
    ): Promise<WorkspaceCrmResult>;
    searchWorkspaceLeads(
      customerId: string,
      searchQuery: string,
      options?: { signal?: AbortSignal },
    ): Promise<WorkspaceCrmResult>;
  };
  getWorkspaceSearchCriteria(
    query: string,
    recordType: "projects" | "leads",
  ): {
    search: string | null;
    number: number | null;
    status:
      | "active"
      | "setup"
      | "ready"
      | "in_progress"
      | "on_hold"
      | "completed"
      | "cancelled"
      | null;
    pipelineStage: "open" | "closed" | null;
  };
};

export = agentCrm;

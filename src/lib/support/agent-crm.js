"use strict";

const WORKSPACE_DATA_LIMIT = 8;

const SEARCH_STOP_WORDS = new Set([
  "a",
  "about",
  "all",
  "and",
  "are",
  "by",
  "can",
  "could",
  "currently",
  "do",
  "does",
  "for",
  "from",
  "give",
  "have",
  "how",
  "i",
  "in",
  "is",
  "it",
  "lead",
  "leads",
  "latest",
  "list",
  "look",
  "many",
  "me",
  "my",
  "of",
  "on",
  "our",
  "please",
  "project",
  "projects",
  "prospect",
  "prospects",
  "recent",
  "search",
  "show",
  "status",
  "summary",
  "summarise",
  "summarize",
  "tell",
  "the",
  "that",
  "to",
  "up",
  "we",
  "what",
  "which",
  "who",
  "workspace",
  "you",
  "your",
]);

const PROJECT_STATUS_TERMS = new Set([
  "active",
  "cancelled",
  "canceled",
  "completed",
  "hold",
  "progress",
  "ready",
  "setup",
]);

const PROJECT_TASK_STATUSES = new Set(["todo", "in_progress", "blocked"]);

function getWorkspaceSearchCriteria(query, recordType) {
  const entityPattern = recordType === "projects" ? "projects?" : "leads?";
  const numberMatch = new RegExp(
    `\\b${entityPattern}\\s*(?:#|number\\s*|no\\.?\\s*)?(\\d{1,8})\\b`,
    "i",
  ).exec(String(query ?? ""));
  const lowerQuery = String(query ?? "").toLowerCase();
  const projectStatus =
    recordType === "projects"
      ? /\bactive\b/.test(lowerQuery)
        ? "active"
        : /\bin[\s_-]+progress\b/.test(lowerQuery)
          ? "in_progress"
          : /\bon[\s_-]+hold\b/.test(lowerQuery)
            ? "on_hold"
            : /\bcompleted\b/.test(lowerQuery)
              ? "completed"
              : /\bcancelled?\b/.test(lowerQuery)
                ? "cancelled"
                : /\bready\b/.test(lowerQuery)
                  ? "ready"
                  : /\bsetup\b/.test(lowerQuery)
                    ? "setup"
                    : null
      : null;
  const pipelineStage =
    recordType === "leads"
      ? /\b(?:open|active)\b/.test(lowerQuery)
        ? "open"
        : /\bclosed\b/.test(lowerQuery)
          ? "closed"
          : null
      : null;
  const normalized = String(query ?? "")
    .normalize("NFKC")
    .replace(new RegExp(`\\b${entityPattern}\\s*(?:#|number\\s*|no\\.?\\s*)?\\d{1,8}\\b`, "gi"), " ")
    .replace(/[^\p{L}\p{N}' -]/gu, " ")
    .split(/\s+/)
    .map((term) => term.trim())
    .filter((term) => {
      const lower = term.toLowerCase();
      if (lower.length < 2 || SEARCH_STOP_WORDS.has(lower)) return false;
      if (
        recordType === "projects" &&
        PROJECT_STATUS_TERMS.has(lower)
      ) {
        return false;
      }
      if (
        recordType === "leads" &&
        /\b(?:open|closed|active)\b/.test(lower)
      ) {
        return false;
      }
      return true;
    })
    .slice(0, 6)
    .join(" ")
    .slice(0, 120);

  return {
    search: numberMatch ? null : normalized || null,
    number: numberMatch ? Number(numberMatch[1]) : null,
    status: projectStatus,
    pipelineStage,
  };
}

function safeText(value, limit) {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return normalized ? normalized.slice(0, limit) : null;
}

function safeDate(value) {
  return typeof value === "string" && value.length <= 40 ? value : null;
}

function isValidDateOnly(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function safeNumber(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function throwInvalidWorkspaceTaskResponse() {
  throw Object.assign(new Error("Workspace task response was invalid."), {
    code: "workspace_data_invalid",
  });
}

function normalizeProjectTasks(record) {
  const hasTaskCount = Object.prototype.hasOwnProperty.call(
    record,
    "openTaskCount",
  );
  const hasTasks = Object.prototype.hasOwnProperty.call(record, "openTasks");
  if (!hasTaskCount && !hasTasks) {
    return { openTaskCount: null, openTasks: null };
  }
  if (
    !hasTaskCount ||
    !hasTasks ||
    safeNumber(record.openTaskCount) === null ||
    !Array.isArray(record.openTasks) ||
    record.openTasks.length > 10
  ) {
    throwInvalidWorkspaceTaskResponse();
  }

  const openTasks = record.openTasks.map((task) => {
    if (
      !task ||
      typeof task !== "object" ||
      Array.isArray(task) ||
      !PROJECT_TASK_STATUSES.has(task.status) ||
      !["activity", "milestone"].includes(task.kind)
    ) {
      throwInvalidWorkspaceTaskResponse();
    }
    const title = safeText(task.title, 160);
    const descriptionValid =
      task.description === null ||
      task.description === undefined ||
      typeof task.description === "string";
    const dueOn = task.dueOn ?? null;
    if (
      !title ||
      !descriptionValid ||
      (dueOn !== null && !isValidDateOnly(dueOn))
    ) {
      throwInvalidWorkspaceTaskResponse();
    }
    return {
      title,
      description: safeText(task.description, 240),
      dueOn,
      status: task.status,
      kind: task.kind,
    };
  });
  const openTaskCount = safeNumber(record.openTaskCount);
  const expectedTaskCount = Math.min(openTaskCount, 10);
  if (openTasks.length !== expectedTaskCount) {
    throwInvalidWorkspaceTaskResponse();
  }
  return { openTaskCount, openTasks };
}

function normalizeRecord(recordType, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value;
  if (recordType === "projects") {
    const projectTasks = normalizeProjectTasks(record);
    return {
      projectNumber: safeNumber(record.projectNumber),
      name: safeText(record.name, 120),
      status: safeText(record.status, 50),
      accountName: safeText(record.accountName, 100),
      serviceCategory: safeText(record.serviceCategory, 80),
      scopeSummary: safeText(record.scopeSummary, 400),
      nextAction: safeText(record.nextAction, 240),
      contractedCompletionOn: safeDate(record.contractedCompletionOn),
      updatedAt: safeDate(record.updatedAt),
      ...projectTasks,
    };
  }
  return {
    leadNumber: safeNumber(record.leadNumber),
    accountName: safeText(record.accountName, 100),
    marketSegment: safeText(record.marketSegment, 80),
    serviceCategory: safeText(record.serviceCategory, 80),
    stage: safeText(record.stage, 50),
    pipelineStage: safeText(record.pipelineStage, 50),
    workModel: safeText(record.workModel, 50),
    scopeSummary: safeText(record.scopeSummary, 400),
    expectedCloseOn: safeDate(record.expectedCloseOn),
    updatedAt: safeDate(record.updatedAt),
  };
}

function normalizeResult(value, recordType) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw Object.assign(new Error("Workspace data response was invalid."), {
      code: "workspace_data_invalid",
    });
  }

  const result = value;
  if (
    result.recordType !== recordType ||
    !Number.isSafeInteger(result.totalCount) ||
    result.totalCount < 0 ||
    typeof result.truncated !== "boolean" ||
    !Array.isArray(result.records)
  ) {
    throw Object.assign(new Error("Workspace data response was invalid."), {
      code: "workspace_data_invalid",
    });
  }

  return {
    recordType,
    totalCount: result.totalCount,
    truncated: result.truncated,
    records: result.records
      .slice(0, WORKSPACE_DATA_LIMIT)
      .map((record) => normalizeRecord(recordType, record))
      .filter(Boolean),
    source: "authenticated",
  };
}

function createWorkspaceCrmTools({ supabase, profiles }) {
  const findProfile = (customerId) =>
    profiles.find((profile) => profile.id === customerId) ?? null;

  async function invokeSearch(customerId, searchQuery, recordType, options = {}) {
    const profile = findProfile(customerId);
    if (!profile?.verified || !profile.workspaceId) {
      throw Object.assign(
        new Error("An active signed-in workspace is required."),
        { code: "identity_unavailable" },
      );
    }
    if (options.signal?.aborted) {
      throw Object.assign(new Error("The workspace lookup was cancelled."), {
        code: "request_aborted",
      });
    }

    const criteria = getWorkspaceSearchCriteria(searchQuery, recordType);
    const functionName =
      recordType === "projects"
        ? "support_agent_search_projects"
        : "support_agent_search_leads";
    const args = {
      p_workspace_id: profile.workspaceId,
      p_search: criteria.search,
      p_limit: WORKSPACE_DATA_LIMIT,
      ...(recordType === "projects"
        ? {
            p_project_number: criteria.number,
            p_status: criteria.status,
          }
        : {
            p_lead_number: criteria.number,
            p_pipeline_stage: criteria.pipelineStage,
          }),
    };

    let request = supabase.rpc(functionName, args);
    if (options.signal && typeof request.abortSignal === "function") {
      request = request.abortSignal(options.signal);
    }
    const { data, error } = await request;
    if (error) {
      console.error(
        `Workspace ${recordType} lookup failed:`,
        typeof error.code === "string" ? error.code : "UnknownError",
      );
      throw Object.assign(
        new Error(`Workspace ${recordType} data is unavailable.`),
        { code: "workspace_data_unavailable" },
      );
    }

    return normalizeResult(data, recordType);
  }

  return {
    searchWorkspaceProjects(customerId, searchQuery, options) {
      return invokeSearch(customerId, searchQuery, "projects", options);
    },
    searchWorkspaceLeads(customerId, searchQuery, options) {
      return invokeSearch(customerId, searchQuery, "leads", options);
    },
  };
}

module.exports = {
  createWorkspaceCrmTools,
  getWorkspaceSearchCriteria,
};

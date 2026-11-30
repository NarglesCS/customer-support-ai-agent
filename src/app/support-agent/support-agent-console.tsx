"use client";

import Link from "next/link";
import ReactMarkdown from "react-markdown";
import {
  type CSSProperties,
  type FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useRouter } from "next/navigation";

import { createSupabaseBrowserClient } from "@/lib/supabase/client";

import type {
  AgentEvent,
  AgentMetrics,
  AgentTrace,
  BrowserRecognition,
  BrowserWindow,
  ChatMessage,
  ChatTurn,
  CustomerProfile,
  ProjectQuickAction,
  ProjectQuickActionConfig,
  RecognitionErrorEvent,
  RecognitionEvent,
  Role,
  ToolStep,
  ToolStatus,
  WorkspaceDataResult,
  WorkspaceLeadRecord,
  WorkspaceProjectRecord,
  WorkspaceRecordReference,
} from "./support-agent-console.types";
import { MetricCard, TraceSection } from "./observability-components";
import styles from "./support-agent.module.css";

const PROJECT_QUICK_ACTIONS: ProjectQuickActionConfig[] = [
  {
    action: "summarize",
    label: "Summarize",
    prompt: "Summarize this project",
  },
  {
    action: "attention",
    label: "What needs attention?",
    prompt: "What needs attention on this project?",
  },
  {
    action: "next_step",
    label: "Recommend next step",
    prompt: "Recommend the next step for this project",
  },
  {
    action: "draft_update",
    label: "Draft customer update",
    prompt: "Draft a customer update for this project",
  },
];

function humanizeWorkspaceValue(value: string | null | undefined) {
  const normalized = value?.replace(/[_-]+/g, " ").trim();
  return normalized
    ? normalized.charAt(0).toUpperCase() + normalized.slice(1)
    : null;
}

function formatWorkspaceDate(value: string | null | undefined) {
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

function formatWorkspaceIntro(results: WorkspaceDataResult[]) {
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

function getSingleWorkspaceReference(
  results: WorkspaceDataResult[] | undefined,
): WorkspaceRecordReference | null {
  if (!results) return null;
  const totalCount = results.reduce((total, result) => total + result.totalCount, 0);
  const records = results.flatMap((result) =>
    result.records.flatMap((record) => {
      const recordNumber =
        "projectNumber" in record ? record.projectNumber : record.leadNumber;
      return recordNumber !== null &&
        Number.isSafeInteger(recordNumber) &&
        recordNumber > 0
        ? [{ recordType: result.recordType, recordNumber }]
        : [];
    }),
  );
  if (totalCount !== 1 || records.length !== 1) return null;
  return records[0];
}

function WorkspaceResultCard({
  record,
  disabled,
  onExplore,
}: {
  record: WorkspaceProjectRecord | WorkspaceLeadRecord;
  disabled: boolean;
  onExplore: (
    prompt: string,
    reference: WorkspaceRecordReference | null,
    action: ProjectQuickAction | null,
  ) => void;
}) {
  const isProject = "projectNumber" in record;
  const label = isProject ? "project" : "lead";
  const number = isProject ? record.projectNumber : record.leadNumber;
  const title = isProject
    ? record.name || "Untitled project"
    : record.accountName || "Unnamed lead";
  const status = isProject ? record.status : record.stage;
  const supportingText = isProject
    ? [record.accountName, record.serviceCategory]
    : [record.marketSegment, record.serviceCategory];
  const openTaskSummary = isProject
    ? record.openTaskCount === null
      ? "Not available in this lookup"
      : record.openTaskCount === 0
        ? "None open"
        : [
            ...(record.openTasks ?? []).slice(0, 3).map((task) =>
              `${task.title} (${humanizeWorkspaceValue(task.status) ?? "Open"}${
                task.dueOn
                  ? `, due ${formatWorkspaceDate(task.dueOn)}`
                  : ", no due date"
              })`,
            ),
            ...(record.openTaskCount > 3
              ? [`${record.openTaskCount - 3} more`]
              : []),
          ].join("; ")
    : null;
  const details: Array<[string, string | null]> = isProject
    ? [
        ["Account", record.accountName],
        ["Service", record.serviceCategory],
        ["Scope", record.scopeSummary],
        ["Next step", record.nextAction],
        ["Target completion", formatWorkspaceDate(record.contractedCompletionOn)],
        ["Last updated", formatWorkspaceDate(record.updatedAt)],
        ["Open project tasks", openTaskSummary],
      ]
    : [
        ["Account", record.accountName],
        ["Market", record.marketSegment],
        ["Service", record.serviceCategory],
        ["Pipeline", humanizeWorkspaceValue(record.pipelineStage)],
        ["Work model", humanizeWorkspaceValue(record.workModel)],
        ["Scope", record.scopeSummary],
        ["Expected close", formatWorkspaceDate(record.expectedCloseOn)],
        ["Last updated", formatWorkspaceDate(record.updatedAt)],
      ];
  const prompt =
    number !== null
      ? `Tell me more about ${label} #${number}`
      : `Show ${label} ${title}`;
  const reference: WorkspaceRecordReference | null =
    number !== null && Number.isSafeInteger(number) && number > 0
      ? {
          recordType: isProject ? "projects" : "leads",
          recordNumber: number,
        }
      : null;

  return (
    <article className={styles.workspaceResultCard}>
      <div className={styles.workspaceResultHeader}>
        <div>
          <h5>
            {title}
            {number !== null && (
              <span className={styles.workspaceRecordNumber}>#{number}</span>
            )}
          </h5>
          <p className={styles.workspaceRecordSubheading}>
            {supportingText.filter(Boolean).join(" · ") || `Fairwind ${label}`}
          </p>
        </div>
        {status && (
          <span className={styles.workspaceStatus}>
            {humanizeWorkspaceValue(status)}
          </span>
        )}
      </div>
      <details className={styles.workspaceResultDetails}>
        <summary>View details</summary>
        <dl>
          {details
            .filter(([, value]) => Boolean(value))
            .map(([detailLabel, value]) => (
              <div key={detailLabel}>
                <dt>{detailLabel}</dt>
                <dd>{value}</dd>
              </div>
            ))}
        </dl>
      </details>
      {isProject ? (
        <div
          className={styles.workspaceQuickActions}
          role="group"
          aria-label={`Project quick actions for ${title}`}
        >
          {PROJECT_QUICK_ACTIONS.map((quickAction) => (
            <button
              className={styles.workspaceExploreButton}
              key={quickAction.action}
              type="button"
              disabled={disabled || !reference}
              onClick={() =>
                onExplore(quickAction.prompt, reference, quickAction.action)
              }
            >
              {quickAction.label}
            </button>
          ))}
        </div>
      ) : (
        <button
          className={styles.workspaceExploreButton}
          type="button"
          disabled={disabled}
          onClick={() => onExplore(prompt, reference, null)}
        >
          Ask about this {label}
        </button>
      )}
    </article>
  );
}

function WorkspaceResultsView({
  results,
  disabled,
  onExplore,
}: {
  results: WorkspaceDataResult[];
  disabled: boolean;
  onExplore: (
    prompt: string,
    reference: WorkspaceRecordReference | null,
    action: ProjectQuickAction | null,
  ) => void;
}) {
  const [filter, setFilter] = useState("");
  const totalRecords = results.reduce(
    (total, result) => total + result.records.length,
    0,
  );
  const normalizedFilter = filter.trim().toLocaleLowerCase();

  return (
    <div className={styles.workspaceResults}>
      <p className={styles.workspaceResultsIntro}>
        {formatWorkspaceIntro(results)}
      </p>
      {totalRecords > 3 && (
        <label className={styles.workspaceFilter}>
          <span>Filter these results</span>
          <input
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Search names, status, or details"
          />
        </label>
      )}
      {results.map((result) => {
        const label = result.recordType === "projects" ? "project" : "lead";
        const title = result.recordType === "projects" ? "Projects" : "Leads";
        const records = result.records.filter((record) =>
          !normalizedFilter ||
          Object.values(record)
            .filter((value) => value !== null)
            .map((value) =>
              typeof value === "string" ? value.replace(/[_-]+/g, " ") : value,
            )
            .join(" ")
            .toLocaleLowerCase()
            .includes(normalizedFilter),
        );
        const countLabel =
          result.truncated || result.totalCount > result.records.length
            ? `${result.records.length} of ${result.totalCount}`
            : String(result.totalCount);

        return (
          <section className={styles.workspaceResultGroup} key={result.recordType}>
            <header>
              <h4>{title}</h4>
              <span>{countLabel} {label}{result.totalCount === 1 ? "" : "s"}</span>
            </header>
            {records.length === 0 ? (
              <p className={styles.workspaceEmptyResults}>
                {result.records.length === 0
                  ? `No matching ${label}s were found.`
                  : "No results match this filter."}
              </p>
            ) : (
              <div className={styles.workspaceResultList}>
                {records.map((record, index) => {
                  const key =
                    "projectNumber" in record
                      ? record.projectNumber ?? `project-${index}`
                      : record.leadNumber ?? `lead-${index}`;
                  return (
                    <WorkspaceResultCard
                      key={key}
                      record={record}
                      disabled={disabled}
                      onExplore={onExplore}
                    />
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

const INITIAL_MESSAGE: ChatMessage = {
  id: "welcome",
  role: "assistant",
  content:
    "I can check your signed-in Fairwind workspace subscription, projects, and leads, and find relevant support guidance. Project tiles can summarize records, surface attention items, recommend next steps, and draft customer updates for review. CRM records remain read-only; contract checks and account actions are simulated.",
  status: "complete",
};

const EMPTY_METRICS: AgentMetrics = {
  estimatedCostUsd: 0,
  embeddingTokens: 0,
  inputTokens: 0,
  latencyMs: 0,
  model: "Local grounded demo",
  outputTokens: 0,
};

function makeId() {
  return globalThis.crypto?.randomUUID?.() ?? `message-${Date.now()}-${Math.random()}`;
}

function formatCost(value: number | null) {
  if (value === null) return "Not configured";
  return `$${value.toFixed(6)}`;
}

function formatConfidence(value: number) {
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
}

function errorMessage(event: unknown) {
  if (
    event instanceof TypeError &&
    /failed to fetch/i.test(event.message)
  ) {
    return "Couldn't reach the support service. Check your connection and try again.";
  }
  if (event instanceof Error && event.message) return event.message;
  return "The support agent could not complete this request.";
}

function isChatTurn(value: unknown): value is ChatTurn {
  return (
    value !== null &&
    typeof value === "object" &&
    "role" in value &&
    (value.role === "user" || value.role === "assistant") &&
    "content" in value &&
    typeof value.content === "string"
  );
}

async function fetchConversationHistory(
  customerId: string,
  signal?: AbortSignal,
) {
  const response = await fetch(
    `/api/support/agent?customerId=${encodeURIComponent(customerId)}`,
    { method: "GET", cache: "no-store", signal },
  );
  let payload: { history?: unknown; error?: unknown };
  try {
    payload = (await response.json()) as typeof payload;
  } catch {
    throw new Error("The conversation service returned an invalid response.");
  }
  if (!response.ok) {
    throw new Error(
      typeof payload.error === "string"
        ? payload.error
        : "Conversation history is unavailable.",
    );
  }
  if (
    !Array.isArray(payload.history) ||
    !payload.history.every(isChatTurn)
  ) {
    throw new Error("The conversation service returned invalid history.");
  }
  return payload.history;
}

function restoreConversationMessages(
  customerId: string,
  history: ChatTurn[],
): ChatMessage[] {
  return [
    INITIAL_MESSAGE,
    ...history.map((turn, index) => ({
      id: `history-${customerId}-${index}`,
      role: turn.role,
      content: turn.content,
      ...(turn.role === "assistant" ? { status: "complete" as const } : {}),
    })),
  ];
}

function subscribeToVoiceSupport() {
  return () => {};
}

function getVoiceSupportSnapshot() {
  if (typeof window === "undefined") return false;
  const browserWindow = window as BrowserWindow;
  return Boolean(
    browserWindow.SpeechRecognition ||
      browserWindow.webkitSpeechRecognition,
  );
}

function getVoiceSupportServerSnapshot() {
  return false;
}

export function SupportAgentConsole() {
  const router = useRouter();
  const [messages, setMessages] = useState<ChatMessage[]>([INITIAL_MESSAGE]);
  const [customerId, setCustomerId] = useState("");
  const [activeWorkspaceReference, setActiveWorkspaceReference] =
    useState<WorkspaceRecordReference | null>(null);
  const [customers, setCustomers] = useState<CustomerProfile[]>([]);
  const [profilesLoading, setProfilesLoading] = useState(true);
  const [profileError, setProfileError] = useState("");
  const [signOutError, setSignOutError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [mode, setMode] = useState<"chat" | "voice">("chat");
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("Loading signed-in workspace");
  const [toolSteps, setToolSteps] = useState<ToolStep[]>([]);
  const [trace, setTrace] = useState<AgentTrace | null>(null);
  const [metrics, setMetrics] = useState<AgentMetrics>(EMPTY_METRICS);
  const [fallbackMessage, setFallbackMessage] = useState("");
  const [fallbackReason, setFallbackReason] = useState("");
  const [observabilityOpen, setObservabilityOpen] = useState(true);
  const [listening, setListening] = useState(false);
  const voiceSupported = useSyncExternalStore(
    subscribeToVoiceSupport,
    getVoiceSupportSnapshot,
    getVoiceSupportServerSnapshot,
  );
  const [voiceSpeaking, setVoiceSpeaking] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const messagesRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeAssistantIdRef = useRef<string | null>(null);
  const recognitionRef = useRef<BrowserRecognition | null>(null);
  const voiceDraftRef = useRef("");
  const modeRef = useRef(mode);

  useEffect(() => {
    const controller = new AbortController();
    const loadProfiles = async () => {
      try {
        const response = await fetch("/api/support/agent", {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });
        let payload: {
          mode?: "authenticated";
          profiles?: CustomerProfile[];
          error?: unknown;
        };
        try {
          payload = (await response.json()) as typeof payload;
        } catch {
          throw new Error("The profile service returned an invalid response.");
        }
        if (!response.ok) {
          throw new Error(
            typeof payload.error === "string"
              ? payload.error
              : "Subscription profiles are unavailable.",
          );
        }
        if (
          payload.mode !== "authenticated" ||
          !Array.isArray(payload.profiles) ||
          payload.profiles.length === 0
        ) {
          throw new Error("The profile service returned no usable profiles.");
        }
        if (controller.signal.aborted) return;

        const selectedProfile = payload.profiles[0];
        if (!selectedProfile) {
          throw new Error("The profile service returned no usable profiles.");
        }
        const history = await fetchConversationHistory(
          selectedProfile.id,
          controller.signal,
        );
        if (controller.signal.aborted) return;

        setCustomers(payload.profiles);
        setCustomerId(selectedProfile.id);
        setMessages(restoreConversationMessages(selectedProfile.id, history));
        setStatus("Authenticated workspace session ready");
      } catch (error) {
        if (!controller.signal.aborted) {
          setProfileError(errorMessage(error));
          setStatus("The workspace conversation is unavailable");
        }
      } finally {
        if (!controller.signal.aborted) setProfilesLoading(false);
      }
    };

    void loadProfiles();
    return () => controller.abort();
  }, []);

  const signOut = async () => {
    setSigningOut(true);
    setSignOutError("");
    try {
      const clearSessionResponse = await fetch("/api/support/agent", {
        method: "DELETE",
        cache: "no-store",
      });
      if (!clearSessionResponse.ok) {
        let error = "The current conversation could not be cleared. Please try again.";
        try {
          const payload = (await clearSessionResponse.json()) as {
            error?: unknown;
          };
          if (typeof payload.error === "string") error = payload.error;
        } catch {
          // Keep the actionable default when the server does not return JSON.
        }
        setSignOutError(error);
      }
      const { error } = await createSupabaseBrowserClient().auth.signOut();
      if (error) {
        setSignOutError("Sign-out failed. Please try again.");
        return;
      }
      router.refresh();
    } catch {
      setSignOutError("The sign-in service is unavailable. Please try again.");
    } finally {
      setSigningOut(false);
    }
  };

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    const container = messagesRef.current;
    container?.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
  }, [messages]);

  const interruptResponse = useCallback((message = "Response interrupted.") => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setVoiceSpeaking(false);
    setLoading(false);
    setStatus(message);
    const activeId = activeAssistantIdRef.current;
    if (activeId) {
      setMessages((current) =>
        current.map((item) =>
          item.id === activeId
            ? { ...item, status: "interrupted" }
            : item,
        ),
      );
      activeAssistantIdRef.current = null;
    }
  }, []);

  const startListening = useCallback(() => {
    if (!voiceSupported) {
      setVoiceError("Live voice input is not supported by this browser.");
      return;
    }
    if (loading || voiceSpeaking) {
      interruptResponse("Listening. Your conversation context is preserved.");
    }
    const browserWindow = window as BrowserWindow;
    const Recognition =
      browserWindow.SpeechRecognition ??
      browserWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setVoiceError("Live voice input is not supported by this browser.");
      return;
    }
    recognitionRef.current?.stop();
    voiceDraftRef.current = "";
    setLiveTranscript("");
    setVoiceError("");
    const recognition = new Recognition();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = "en-US";
    recognition.onresult = (event) => {
      let interim = "";
      const finalParts: string[] = [];
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result.isFinal) finalParts.push(result[0].transcript.trim());
        else interim += result[0].transcript;
      }
      if (finalParts.length > 0) {
        voiceDraftRef.current = [
          voiceDraftRef.current,
          ...finalParts,
        ].filter(Boolean).join(" ");
      }
      setLiveTranscript(
        [voiceDraftRef.current, interim.trim()].filter(Boolean).join(" "),
      );
    };
    recognition.onerror = (event) => {
      setVoiceError(
        event.error === "not-allowed"
          ? "Allow microphone access in your browser to use voice mode."
          : "Voice input stopped. You can retry or type your message.",
      );
    };
    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
      const transcript = voiceDraftRef.current.trim();
      if (transcript) {
        setInput((current) =>
          [current.trim(), transcript].filter(Boolean).join(" "),
        );
        setStatus("Transcript ready. Review it, then send when you're ready.");
      }
    };
    recognitionRef.current = recognition;
    setListening(true);
    setStatus("Listening for your message");
    try {
      recognition.start();
    } catch {
      setListening(false);
      setVoiceError("The microphone could not be started. Please try again.");
    }
  }, [interruptResponse, loading, voiceSpeaking, voiceSupported]);

  const stopListening = useCallback(() => {
    recognitionRef.current?.stop();
    setListening(false);
  }, []);

  const resetForCustomer = useCallback(
    (nextCustomerId: string) => {
      if (nextCustomerId === customerId) return;
      stopListening();
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      setVoiceSpeaking(false);
      setCustomerId(nextCustomerId);
      setActiveWorkspaceReference(null);
      setMessages([INITIAL_MESSAGE]);
      setInput("");
      setToolSteps([]);
      setTrace(null);
      setMetrics(EMPTY_METRICS);
      setFallbackMessage("");
      setFallbackReason("");
      setLiveTranscript("");
      setVoiceError("");
      setProfileError("");
      setProfilesLoading(true);
      setStatus("Loading workspace conversation");
      void fetchConversationHistory(nextCustomerId)
        .then((history) => {
          setMessages(restoreConversationMessages(nextCustomerId, history));
          setStatus("Ready for a support request in this workspace");
        })
        .catch((error) => {
          setProfileError(errorMessage(error));
          setStatus("The workspace conversation is unavailable");
        })
        .finally(() => setProfilesLoading(false));
    },
    [customerId, stopListening],
  );

  const applyEvent = useCallback(
    (event: AgentEvent, assistantId: string) => {
      if (event.type === "status") {
        setStatus(event.message);
      } else if (event.type === "tool") {
        setToolSteps((current) => {
          const next = current.filter((step) => step.tool !== event.tool);
          return [...next, event];
        });
      } else if (event.type === "trace") {
        setTrace(event.trace);
      } else if (event.type === "delta") {
        setMessages((current) =>
          current.map((item) =>
            item.id === assistantId
              ? { ...item, content: item.content + event.text }
              : item,
          ),
        );
      } else if (event.type === "replace") {
        setMessages((current) =>
          current.map((item) =>
            item.id === assistantId
              ? { ...item, content: event.text }
              : item,
          ),
        );
      } else if (event.type === "fallback") {
        setFallbackMessage(event.message);
        setFallbackReason(event.reason);
      } else if (event.type === "error") {
        setMessages((current) =>
          current.map((item) =>
            item.id === assistantId
              ? { ...item, content: event.message, status: "error" }
              : item,
          ),
        );
        setStatus("The response could not be completed");
      } else if (event.type === "done") {
        if (!event.workspaceAction) {
          setActiveWorkspaceReference(
            getSingleWorkspaceReference(event.workspaceData),
          );
        }
        setMetrics(event.metrics);
        setStatus(
          event.escalated
            ? "Human review recommended"
            : event.responseKind === "greeting"
              ? "Ready to help"
              : event.responseKind === "workspace_data"
                ? "Workspace data summary ready"
                : event.responseKind === "workspace_action"
                  ? "Project quick action ready"
              : "Grounded response ready",
        );
        setMessages((current) =>
          current.map((item) =>
            item.id === assistantId
              ? {
                  ...item,
                  content: event.answer,
                  status: event.escalated ? "escalated" : "complete",
                  workspaceData: event.workspaceAction
                    ? undefined
                    : event.workspaceData,
                }
              : item,
          ),
        );
        if (
          modeRef.current === "voice" &&
          "speechSynthesis" in window &&
          event.answer
        ) {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(event.answer);
          utterance.onstart = () => setVoiceSpeaking(true);
          utterance.onend = () => setVoiceSpeaking(false);
          utterance.onerror = () => setVoiceSpeaking(false);
          window.speechSynthesis.speak(utterance);
        }
      }
    },
    [],
  );

  const sendMessage = useCallback(
    async (
      event?: FormEvent<HTMLFormElement>,
      messageOverride?: string,
      workspaceReferenceOverride?: WorkspaceRecordReference | null,
      workspaceAction?: ProjectQuickAction | null,
    ) => {
      event?.preventDefault();
      const message = (messageOverride ?? input).trim();
      if (!message || loading || profileError || profilesLoading) return;
      const workspaceReference =
        workspaceReferenceOverride === undefined
          ? activeWorkspaceReference
          : workspaceReferenceOverride;

      const userMessageId = makeId();
      const assistantId = makeId();
      const controller = new AbortController();
      activeAssistantIdRef.current = assistantId;
      abortRef.current = controller;
      setMessages((current) => [
        ...current,
        { id: userMessageId, role: "user", content: message },
        { id: assistantId, role: "assistant", content: "", status: "streaming" },
      ]);
      setInput("");
      setLoading(true);
      setStatus("Starting support checks");
      setToolSteps([]);
      setTrace(null);
      setFallbackMessage("");
      setFallbackReason("");
      setVoiceError("");

      try {
        const response = await fetch("/api/support/agent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customerId,
            message,
            ...(workspaceReference ? { workspaceReference } : {}),
            ...(workspaceAction ? { workspaceAction } : {}),
          }),
          signal: controller.signal,
        });
        if (!response.ok) {
          let messageFromServer = "Support-agent request failed.";
          try {
            const body = (await response.json()) as { error?: unknown };
            if (typeof body.error === "string") {
              messageFromServer = body.error;
            }
          } catch {
            // Keep the actionable default when the server does not return JSON.
          }
          throw new Error(messageFromServer);
        }
        if (!response.body) {
          throw new Error("The support-agent stream is unavailable.");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let completed = false;
        const consumeEvent = (rawEvent: string) => {
          const data = rawEvent
            .split(/\r?\n/)
            .find((line) => line.startsWith("data:"))
            ?.slice(5)
            .trim();
          if (!data) return;
          let parsed: AgentEvent;
          try {
            parsed = JSON.parse(data) as AgentEvent;
          } catch {
            return;
          }
          if (parsed.type === "done" || parsed.type === "error") {
            completed = true;
          }
          applyEvent(parsed, assistantId);
        };

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop() ?? "";
          for (const block of blocks) consumeEvent(block);
        }
        if (buffer) consumeEvent(buffer);
        if (!completed && !controller.signal.aborted) {
          throw new Error("The support-agent stream ended before it completed.");
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          const messageText = errorMessage(error);
          setMessages((current) =>
            current.map((item) =>
              item.id === assistantId
                ? { ...item, content: messageText, status: "error" }
                : item,
            ),
          );
          setStatus("The request could not be completed");
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          activeAssistantIdRef.current = null;
          setLoading(false);
        }
      }
    },
    [
      activeWorkspaceReference,
      applyEvent,
      customerId,
      input,
      loading,
      profileError,
      profilesLoading,
    ],
  );

  const handleVoiceControl = () => {
    if (listening) {
      stopListening();
      return;
    }
    if (loading || voiceSpeaking) {
      startListening();
      return;
    }
    startListening();
  };

  const activeCustomer = customers.find((customer) => customer.id === customerId) ??
    customers[0] ?? {
      id: "",
      displayName: profilesLoading ? "Loading workspace..." : "No workspace available",
      businessName: "Fairwind",
      tier: null,
      subscriptionStatus: null,
      seatLimit: null,
      addOns: [],
    };

  return (
    <main className={styles.page}>
      <header className={styles.topbar}>
        <Link className={styles.brand} href="/" aria-label="Customer Support AI home">
          <span className={styles.brandMark} aria-hidden="true">S</span>
          <span>support ai</span>
          <span className={styles.brandDivider} />
          <span className={styles.productName}>Support desk</span>
        </Link>
        <div className={styles.topbarRight}>
          <span className={styles.roleBadge}>Signed in · Fairwind</span>
          <span className={styles.safetyLabel}>
            <span className={styles.safetyDot} />
            Authenticated session
          </span>
          <button
            className={styles.signOutButton}
            disabled={signingOut}
            onClick={() => void signOut()}
            type="button"
          >
            {signingOut ? "Signing out..." : "Sign out"}
          </button>
        </div>
      </header>
      {signOutError && (
        <p className={styles.signOutError} role="alert">
          {signOutError}
        </p>
      )}

      <div className={styles.content}>
        <section className={styles.heading}>
          <div>
            <p className={styles.eyebrow}>CUSTOMER SUPPORT · AI ASSISTANT</p>
            <h1>Resolve with confidence.</h1>
            <p className={styles.subtitle}>
              Use your signed-in Fairwind workspace data and approved support guidance;
              contract checks and account actions remain simulations.
            </p>
          </div>
          <div className={styles.sessionStatus}>
            <span className={styles.onlineDot} />
            <div>
              <strong>{status}</strong>
              <span>Chat and voice share this conversation</span>
            </div>
          </div>
        </section>

        <section className={styles.workspace} aria-label="Support agent workspace">
          <aside className={styles.contextPanel} aria-label="Customer context">
            <div className={styles.panelHeading}>
              <div>
                <span className={styles.sectionEyebrow}>CUSTOMER CONTEXT</span>
                <h2>Signed-in workspace</h2>
              </div>
              <span className={styles.sampleBadge}>
                VERIFIED
              </span>
            </div>

            {customers.length > 1 && (
              <>
                <label className={styles.fieldLabel} htmlFor="workspace-selector">
                  Choose a Fairwind workspace
                </label>
                <select
                  id="workspace-selector"
                  className={styles.select}
                  value={customerId}
                  onChange={(event) => resetForCustomer(event.target.value)}
                  disabled={loading || profilesLoading}
                >
                  {customers.map((customer) => (
                    <option key={customer.id} value={customer.id}>
                      {customer.displayName} · {customer.businessName}
                    </option>
                  ))}
                </select>
              </>
            )}

            <div className={styles.customerCard}>
              <div className={styles.avatar} aria-hidden="true">
                {activeCustomer.displayName
                  .split(" ")
                  .map((part) => part[0])
                  .join("")}
              </div>
              <div>
                <strong>{activeCustomer.displayName}</strong>
                <span>{activeCustomer.businessName}</span>
                <span>
                  Plan {activeCustomer.tier ?? "not available"} ·{" "}
                  {activeCustomer.subscriptionStatus ?? "status unavailable"} ·{" "}
                  {activeCustomer.seatLimit === null ||
                  activeCustomer.seatLimit === undefined
                    ? "seat limit unavailable"
                    : `${activeCustomer.seatLimit} seats`}
                </span>
                <span>
                  Add-ons: {activeCustomer.addOns?.length
                    ? activeCustomer.addOns.join(", ")
                    : "none listed"}
                </span>
              </div>
            </div>
            {profileError && (
              <p className={styles.voiceError} role="alert">
                {profileError}
              </p>
            )}

            <div className={styles.contextDivider} />
            <p className={styles.sectionEyebrow}>ORCHESTRATION</p>
            <ol className={styles.toolList}>
              {[
                ["identity", "Verify signed-in membership"],
                ["subscription", "Read subscription"],
                ["contract", "Simulated contract check"],
              ].map(([tool, label], index) => {
                const step = toolSteps.find((item) => item.tool === tool);
                const sessionContextLoaded =
                  !profilesLoading &&
                  !profileError &&
                  (tool === "subscription" || tool === "contract");
                const complete =
                  step?.status === "complete" || sessionContextLoaded;
                return (
                  <li className={styles.toolItem} key={tool}>
                    <span
                      className={`${styles.toolNumber} ${
                        complete
                          ? styles.toolNumberComplete
                          : step?.status === "failed"
                            ? styles.toolNumberFailed
                            : ""
                      }`}
                    >
                      {complete
                        ? "✓"
                        : step?.status === "failed"
                          ? "!"
                          : index + 1}
                    </span>
                    <span className={styles.toolLabel}>
                      <strong>{label}</strong>
                      <small>
                        {step?.summary ??
                          (sessionContextLoaded
                            ? tool === "subscription"
                              ? "Loaded for this session"
                              : "Simulation loaded for this session"
                            : step?.status === "skipped"
                              ? "Awaiting verification"
                              : tool === "identity"
                                ? "Verified on each request"
                                : "Loading session context")}
                      </small>
                    </span>
                    {step?.status === "running" && (
                      <span className={styles.spinner} aria-label="Running" />
                    )}
                  </li>
                );
              })}
            </ol>

            <div className={styles.disclaimer}>
              <span aria-hidden="true">i</span>
              <p>
                {profileError
                  ? "The configured profile source could not be loaded. Requests are disabled until it is available."
                  : "Subscription and CRM data are read-only. Project quick actions provide local insights or unsent drafts; contract checks and account actions remain simulated, with no database writes."}
              </p>
            </div>
          </aside>

          <section className={styles.conversationPanel} aria-label="Conversation">
            <div className={styles.conversationHeader}>
              <div className={styles.modeTabs} role="tablist" aria-label="Conversation mode">
                <button
                  className={mode === "chat" ? styles.modeTabActive : styles.modeTab}
                  type="button"
                  role="tab"
                  aria-selected={mode === "chat"}
                  onClick={() => {
                    stopListening();
                    setMode("chat");
                  }}
                >
                  <span aria-hidden="true">▤</span>
                  Chat
                </button>
                <button
                  className={mode === "voice" ? styles.modeTabActive : styles.modeTab}
                  type="button"
                  role="tab"
                  aria-selected={mode === "voice"}
                  onClick={() => {
                    stopListening();
                    setMode("voice");
                  }}
                >
                  <span aria-hidden="true">◖</span>
                  Voice
                </button>
              </div>
              <button
                className={styles.observabilityButton}
                type="button"
                aria-expanded={observabilityOpen}
                aria-controls="observability-drawer"
                onClick={() => setObservabilityOpen((open) => !open)}
              >
                <span aria-hidden="true">⌁</span>
                Traces & metrics
                <span className={styles.chevron} aria-hidden="true">
                  {observabilityOpen ? "−" : "+"}
                </span>
              </button>
            </div>

            <div className={styles.conversationBody}>
              <div className={styles.chatColumn}>
                <div className={styles.messages} aria-live="polite" ref={messagesRef}>
                  {messages.map((item) => (
                    <article
                      key={item.id}
                      className={
                        item.role === "user"
                          ? styles.userMessage
                          : styles.assistantMessage
                      }
                    >
                      {item.role === "assistant" && (
                        <div className={styles.assistantAvatar} aria-hidden="true">
                          S
                        </div>
                      )}
                      <div className={styles.messageContent}>
                        <div className={styles.messageMeta}>
                          <strong>{item.role === "user" ? "You" : "Support AI agent"}</strong>
                          {item.status === "streaming" && (
                            <span className={styles.typingLabel}>Responding</span>
                          )}
                          {item.status === "interrupted" && (
                            <span className={styles.interruptedLabel}>Interrupted</span>
                          )}
                          {item.status === "escalated" && (
                            <span className={styles.escalatedLabel}>Human review</span>
                          )}
                        </div>
                        <div className={styles.messageText}>
                          {item.role === "assistant" ? (
                            item.workspaceData?.length ? null : (
                              <ReactMarkdown>{item.content}</ReactMarkdown>
                            )
                          ) : (
                            <p>{item.content}</p>
                          )}
                          {item.status === "streaming" && (
                            <span className={styles.cursor} aria-hidden="true" />
                          )}
                        </div>
                        {item.workspaceData && item.workspaceData.length > 0 && (
                          <WorkspaceResultsView
                            results={item.workspaceData}
                            disabled={loading || Boolean(profileError)}
                            onExplore={(prompt, reference, action) => {
                              setActiveWorkspaceReference(reference);
                              void sendMessage(
                                undefined,
                                prompt,
                                reference,
                                action,
                              );
                            }}
                          />
                        )}
                      </div>
                    </article>
                  ))}
                  {loading && (
                    <div className={styles.progressLine} role="status">
                      <span className={styles.spinner} />
                      <span>{status}</span>
                    </div>
                  )}
                </div>

                {fallbackMessage && (
                  <div className={styles.fallbackNotice} role="status">
                    <strong>Local support mode</strong>
                    <span>{fallbackMessage}</span>
                    <details>
                      <summary>Planner diagnostic</summary>
                      <code>{fallbackReason}</code>
                    </details>
                  </div>
                )}

                {mode === "voice" && (
                  <section className={styles.voicePanel} aria-label="Voice controls">
                    <div className={styles.voiceVisual}>
                      <div
                        className={`${styles.waveform} ${
                          listening ? styles.waveformActive : ""
                        } ${voiceSpeaking ? styles.waveformSpeaking : ""}`}
                        aria-label={
                          listening
                            ? "Microphone listening"
                            : voiceSpeaking
                              ? "Agent speaking"
                              : "Voice waveform idle"
                        }
                      >
                        {Array.from({ length: 19 }, (_, index) => (
                          <span
                            key={index}
                            style={
                              {
                                "--wave-index": index,
                              } as CSSProperties & {
                                "--wave-index": number;
                              }
                            }
                          />
                        ))}
                      </div>
                      <div className={styles.voiceStatus}>
                        <strong>
                          {listening
                            ? "Listening"
                            : voiceSpeaking
                              ? "Agent speaking"
                              : "Voice session ready"}
                        </strong>
                        <span>
                          {voiceSupported
                            ? "Your transcript stays in this conversation."
                            : "Voice recognition is not available in this browser."}
                        </span>
                      </div>
                    </div>
                    <button
                      className={
                        listening || loading || voiceSpeaking
                          ? styles.voiceButtonActive
                          : styles.voiceButton
                      }
                      type="button"
                      onClick={handleVoiceControl}
                      disabled={(!voiceSupported && !listening) || profilesLoading || Boolean(profileError)}
                    >
                      <span aria-hidden="true">
                        {listening ? "■" : loading || voiceSpeaking ? "↯" : "●"}
                      </span>
                      {listening
                        ? "Finish speaking"
                        : loading || voiceSpeaking
                          ? "Interrupt and speak"
                          : "Start speaking"}
                    </button>
                    {liveTranscript && (
                      <p className={styles.liveTranscript}>
                        <span>Live transcript</span>
                        {liveTranscript}
                      </p>
                    )}
                    {voiceError && (
                      <p className={styles.voiceError} role="alert">
                        {voiceError}
                      </p>
                    )}
                  </section>
                )}

                <form className={styles.composer} onSubmit={sendMessage}>
                  <label className={styles.srOnly} htmlFor="support-message">
                    Ask the support agent
                  </label>
                  <textarea
                    id="support-message"
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        void sendMessage();
                      }
                    }}
                    placeholder="Ask about account access, billing, plans, or contract status…"
                    rows={2}
                    maxLength={3000}
                    disabled={loading || profilesLoading || Boolean(profileError)}
                  />
                  <button
                    className={styles.sendButton}
                    type="submit"
                    disabled={!input.trim() || loading || profilesLoading || Boolean(profileError)}
                    aria-label="Send message"
                  >
                    <span aria-hidden="true">↑</span>
                  </button>
                </form>
                <div className={styles.composerFoot}>
                  <span>Enter to send · Shift + Enter for a new line</span>
                  <span>{input.length}/3000</span>
                </div>
              </div>

              {observabilityOpen && (
                <aside
                  className={styles.observability}
                  id="observability-drawer"
                  aria-label="Observability drawer"
                >
                  <div className={styles.observabilityHeading}>
                    <div>
                      <span className={styles.sectionEyebrow}>LIVE TELEMETRY</span>
                      <h2>Observability</h2>
                    </div>
                    <span className={styles.liveBadge}>
                      <span />
                      LIVE
                    </span>
                  </div>

                  <div className={styles.metricsGrid}>
                    <MetricCard
                      label="Latency"
                      value={metrics.latencyMs ? `${metrics.latencyMs} ms` : "—"}
                    />
                    <MetricCard
                      label="Est. cost"
                      value={formatCost(metrics.estimatedCostUsd)}
                    />
                    <MetricCard
                      label="Tokens in"
                      value={metrics.inputTokens ? String(metrics.inputTokens) : "—"}
                    />
                    <MetricCard
                      label="Embedding tokens"
                      value={String(metrics.embeddingTokens ?? "—")}
                    />
                    <MetricCard
                      label="Tokens out"
                      value={metrics.outputTokens ? String(metrics.outputTokens) : "—"}
                    />
                  </div>

                  <TraceSection
                    title="Execution steps"
                    detail={toolSteps.length ? `${toolSteps.length} steps` : "Waiting"}
                  >
                    {toolSteps.length === 0 ? (
                      <p className={styles.emptyTrace}>
                        Send a message to see live tool progress.
                      </p>
                    ) : (
                      <ol className={styles.traceSteps}>
                        {toolSteps.map((step) => (
                          <li key={step.tool}>
                            <span
                              className={`${styles.stepDot} ${
                                step.status === "failed"
                                  ? styles.stepDotFailed
                                  : step.status === "complete"
                                    ? styles.stepDotComplete
                                    : ""
                              }`}
                            />
                            <div>
                              <strong>{step.label}</strong>
                              <span>{step.summary}</span>
                              <small>
                                {step.status === "running"
                                  ? "In progress"
                                  : step.status === "skipped"
                                    ? "Skipped"
                                    : `${step.latencyMs} ms`}
                              </small>
                            </div>
                          </li>
                        ))}
                      </ol>
                    )}
                  </TraceSection>

                  <TraceSection
                    title="Grounding & retrieval"
                    detail={trace ? formatConfidence(trace.confidence) : "—"}
                  >
                    {trace ? (
                      <>
                        <p className={styles.traceSubtext}>
                          {trace.policySource === "not searched"
                            ? "No policy search needed for this response"
                            : trace.grounding.verified
                              ? `Verified · threshold ${formatConfidence(trace.confidenceThreshold)}`
                              : "No sufficiently relevant policy match"}
                        </p>
                        <p className={styles.traceSource}>{trace.policySource}</p>
                        {trace.retrievedDocuments.length > 0 ? (
                          <ul className={styles.policyList}>
                            {trace.retrievedDocuments.map((document) => (
                              <li key={document.id}>
                                <span>
                                  {document.sourceUrl ? (
                                    <a
                                      href={document.sourceUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                    >
                                      {document.title}
                                    </a>
                                  ) : (
                                    document.title
                                  )}
                                </span>
                                <strong>{formatConfidence(document.score)}</strong>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className={styles.emptyTrace}>
                            No policy documents retrieved.
                          </p>
                        )}
                        {trace.escalated && (
                          <p className={styles.escalationNote}>
                            Human review recommended for this request.
                          </p>
                        )}
                      </>
                    ) : (
                      <p className={styles.emptyTrace}>
                        Policy matches and confidence appear after retrieval.
                      </p>
                    )}
                  </TraceSection>

                  <TraceSection
                    title="Prompt trace"
                    detail={trace?.model ?? metrics.model}
                  >
                    {trace?.agentPlan && (
                      <p className={styles.traceSubtext}>
                        Route:{" "}
                        {trace.agentPlan.tools.length
                          ? trace.agentPlan.tools.join(" -> ")
                          : trace.agentPlan.responseMode}
                      </p>
                    )}
                    <ul className={styles.promptList}>
                      {(trace?.promptTrace ?? [
                        "Retrieved policy is the source of truth.",
                        "Account changes are simulations only.",
                        "Sensitive or uncertain requests escalate.",
                      ]).map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </TraceSection>
                  {trace?.warning && (
                    <p className={styles.warningNote}>
                      {trace.warning === "local_vector_index_empty"
                        ? "No local semantic index found; the demo policy fallback is active. Ingest the customer-facing documents to enable semantic retrieval."
                        : trace.warning === "embedding_provider_not_configured"
                          ? "No embedding provider is configured; the demo policy fallback is active."
                          : "Vector retrieval is unavailable; the demo policy fallback is active."}
                    </p>
                  )}
                </aside>
              )}
            </div>
          </section>
        </section>

        <footer className={styles.pageFooter}>
          <span>Customer Support AI · interactive demo</span>
          <span>Any customer action requires human confirmation</span>
        </footer>
      </div>
    </main>
  );
}

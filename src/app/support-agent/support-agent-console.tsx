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
} from "react";
import { useRouter } from "next/navigation";

import { createSupabaseBrowserClient } from "@/lib/supabase/client";

import { EMPTY_METRICS, INITIAL_MESSAGE, PROJECT_QUICK_ACTIONS } from "./constants";
import { useSupportAgentVoice } from "./hooks/use-support-agent-voice";
import type {
  AgentEvent,
  AgentMetrics,
  AgentTrace,
  ChatMessage,
  CustomerProfile,
  ProjectQuickAction,
  Role,
  ToolStep,
  ToolStatus,
  WorkspaceDataResult,
  WorkspaceLeadRecord,
  WorkspaceProjectRecord,
  WorkspaceRecordReference,
} from "./support-agent-console.types";
import {
  errorMessage,
  fetchConversationHistory,
  makeId,
  restoreConversationMessages,
} from "./utils/conversation";
import {
  formatConfidence,
  formatCost,
  formatWorkspaceDate,
  formatWorkspaceIntro,
  humanizeWorkspaceValue,
} from "./utils/formatters";
import { getSingleWorkspaceReference } from "./utils/workspace";
import { MetricCard, TraceSection } from "./observability-components";
import styles from "./support-agent.module.css";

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
  const onTranscriptReady = useCallback((transcript: string) => {
    setInput((current) =>
      [current.trim(), transcript].filter(Boolean).join(" "),
    );
    setStatus("Transcript ready. Review it, then send when you're ready.");
  }, []);
  const voice = useSupportAgentVoice({
    onTranscriptReady,
    onStatusChange: setStatus,
  });
  const [toolSteps, setToolSteps] = useState<ToolStep[]>([]);
  const [trace, setTrace] = useState<AgentTrace | null>(null);
  const [metrics, setMetrics] = useState<AgentMetrics>(EMPTY_METRICS);
  const [fallbackMessage, setFallbackMessage] = useState("");
  const [fallbackReason, setFallbackReason] = useState("");
  const [observabilityOpen, setObservabilityOpen] = useState(true);
  const messagesRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeAssistantIdRef = useRef<string | null>(null);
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

  const interruptResponse = useCallback(
    (message = "Response interrupted.") => {
      abortRef.current?.abort();
      abortRef.current = null;
      voice.cancelSpeech();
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
    },
    [voice.cancelSpeech],
  );

  const startListening = useCallback(() => {
    if (!voice.supported) {
      voice.startListening();
      return;
    }
    if (loading || voice.speaking) {
      interruptResponse("Listening. Your conversation context is preserved.");
    }
    voice.startListening();
  }, [
    interruptResponse,
    loading,
    voice.speaking,
    voice.startListening,
    voice.supported,
  ]);

  const resetForCustomer = useCallback(
    (nextCustomerId: string) => {
      if (nextCustomerId === customerId) return;
      voice.reset();
      setCustomerId(nextCustomerId);
      setActiveWorkspaceReference(null);
      setMessages([INITIAL_MESSAGE]);
      setInput("");
      setToolSteps([]);
      setTrace(null);
      setMetrics(EMPTY_METRICS);
      setFallbackMessage("");
      setFallbackReason("");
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
    [customerId, voice.reset],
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
        if (modeRef.current === "voice" && event.answer) {
          voice.speakResponse(event.answer);
        }
      }
    },
    [voice.speakResponse],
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
      voice.clearError();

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
      voice.clearError,
    ],
  );

  const handleVoiceControl = () => {
    if (voice.listening) {
      voice.stopListening();
      return;
    }
    if (loading || voice.speaking) {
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
                    voice.stopListening();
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
                    voice.stopListening();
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
                          voice.listening ? styles.waveformActive : ""
                        } ${voice.speaking ? styles.waveformSpeaking : ""}`}
                        aria-label={
                          voice.listening
                            ? "Microphone listening"
                            : voice.speaking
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
                          {voice.listening
                            ? "Listening"
                            : voice.speaking
                              ? "Agent speaking"
                              : "Voice session ready"}
                        </strong>
                        <span>
                          {voice.supported
                            ? "Your transcript stays in this conversation."
                            : "Voice recognition is not available in this browser."}
                        </span>
                      </div>
                    </div>
                    <button
                      className={
                        voice.listening || loading || voice.speaking
                          ? styles.voiceButtonActive
                          : styles.voiceButton
                      }
                      type="button"
                      onClick={handleVoiceControl}
                      disabled={(!voice.supported && !voice.listening) || profilesLoading || Boolean(profileError)}
                    >
                      <span aria-hidden="true">
                        {voice.listening ? "■" : loading || voice.speaking ? "↯" : "●"}
                      </span>
                      {voice.listening
                        ? "Finish speaking"
                        : loading || voice.speaking
                          ? "Interrupt and speak"
                          : "Start speaking"}
                    </button>
                    {voice.liveTranscript && (
                      <p className={styles.liveTranscript}>
                        <span>Live transcript</span>
                        {voice.liveTranscript}
                      </p>
                    )}
                    {voice.error && (
                      <p className={styles.voiceError} role="alert">
                        {voice.error}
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

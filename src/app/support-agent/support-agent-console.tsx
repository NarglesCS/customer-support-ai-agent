"use client";

import Link from "next/link";
import {
  type CSSProperties,
  type FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import agentPolicies from "@/lib/support/agent-policies.js";

import styles from "./support-agent.module.css";

const { listDemoCustomers } = agentPolicies;
const CUSTOMERS = listDemoCustomers();

type Role = "user" | "assistant";
type MessageStatus = "streaming" | "complete" | "interrupted" | "error" | "escalated";

type ChatMessage = {
  id: string;
  role: Role;
  content: string;
  status?: MessageStatus;
};

type ToolStatus = "running" | "complete" | "failed" | "skipped";

type ToolStep = {
  tool: string;
  label: string;
  status: ToolStatus;
  summary: string;
  latencyMs: number;
};

type AgentMetrics = {
  estimatedCostUsd: number | null;
  inputTokens: number;
  latencyMs: number;
  model: string;
  outputTokens: number;
};

type AgentTrace = {
  confidence: number;
  confidenceThreshold: number;
  escalated: boolean;
  grounding: { verified: boolean; matchedTerms: string[] };
  model: string;
  policySource: string;
  promptTrace: string[];
  retrievedDocuments: Array<{ id: string; title: string; score: number }>;
  toolSteps: ToolStep[];
  warning: string | null;
};

type AgentEvent =
  | { type: "status"; message: string }
  | { type: "tool"; tool: string; label: string; status: ToolStatus; summary: string; latencyMs: number }
  | { type: "trace"; trace: AgentTrace }
  | { type: "delta"; text: string }
  | { type: "replace"; text: string }
  | { type: "fallback"; reason: string; message: string }
  | { type: "error"; message: string }
  | {
      type: "done";
      answer: string;
      escalated: boolean;
      confidence: number;
      metrics: AgentMetrics;
    };

type RecognitionResult = {
  isFinal: boolean;
  0: { transcript: string };
};

type RecognitionEvent = {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
};

type RecognitionErrorEvent = { error: string };

type BrowserRecognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type BrowserWindow = Window & {
  SpeechRecognition?: new () => BrowserRecognition;
  webkitSpeechRecognition?: new () => BrowserRecognition;
};

type Props = {
  demoMode: boolean;
  role: "admin" | "agent";
};

const INITIAL_MESSAGE: ChatMessage = {
  id: "welcome",
  role: "assistant",
  content:
    "I can check a synthetic customer's identity, subscription, and contract, then find relevant support guidance. Every account action in this console is a non-persistent simulation.",
  status: "complete",
};

const EMPTY_METRICS: AgentMetrics = {
  estimatedCostUsd: 0,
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
  if (event instanceof Error && event.message) return event.message;
  return "The support agent could not complete this request.";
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

export function SupportAgentConsole({ demoMode, role }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([INITIAL_MESSAGE]);
  const [turns, setTurns] = useState<Array<{ role: Role; content: string }>>([]);
  const [customerId, setCustomerId] = useState("demo-cedarline");
  const [simulation, setSimulation] = useState("none");
  const [mode, setMode] = useState<"chat" | "voice">("chat");
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("Ready for a sample support request");
  const [toolSteps, setToolSteps] = useState<ToolStep[]>([]);
  const [trace, setTrace] = useState<AgentTrace | null>(null);
  const [metrics, setMetrics] = useState<AgentMetrics>(EMPTY_METRICS);
  const [fallbackMessage, setFallbackMessage] = useState("");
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
  const turnsRef = useRef(turns);
  const recognitionRef = useRef<BrowserRecognition | null>(null);
  const voiceDraftRef = useRef("");
  const modeRef = useRef(mode);

  useEffect(() => {
    turnsRef.current = turns;
  }, [turns]);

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
      setMessages([INITIAL_MESSAGE]);
      turnsRef.current = [];
      setTurns([]);
      setInput("");
      setToolSteps([]);
      setTrace(null);
      setMetrics(EMPTY_METRICS);
      setFallbackMessage("");
      setLiveTranscript("");
      setVoiceError("");
      setStatus("Ready for a sample support request");
    },
    [customerId, stopListening],
  );

  const applyEvent = useCallback(
    (event: AgentEvent, assistantId: string, userMessage: string) => {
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
        setMetrics(event.metrics);
        setStatus(
          event.escalated
            ? "Human review recommended"
            : "Grounded response ready",
        );
        setMessages((current) =>
          current.map((item) =>
            item.id === assistantId
              ? {
                  ...item,
                  content: event.answer,
                  status: event.escalated ? "escalated" : "complete",
                }
              : item,
          ),
        );
        const nextTurns = [
          ...turnsRef.current,
          { role: "user" as const, content: userMessage },
          { role: "assistant" as const, content: event.answer },
        ].slice(-12);
        turnsRef.current = nextTurns;
        setTurns(nextTurns);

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
    async (event?: FormEvent<HTMLFormElement>) => {
      event?.preventDefault();
      const message = input.trim();
      if (!message || loading) return;

      const userMessageId = makeId();
      const assistantId = makeId();
      const controller = new AbortController();
      const priorTurns = turnsRef.current.slice(-12);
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
      setVoiceError("");

      try {
        const response = await fetch("/api/support/agent", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customerId,
            history: priorTurns,
            message,
            simulation,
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
          applyEvent(parsed, assistantId, message);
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
    [applyEvent, customerId, input, loading, simulation],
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

  const activeCustomer =
    CUSTOMERS.find((customer) => customer.id === customerId) ?? CUSTOMERS[0];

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
          <span className={styles.roleBadge}>
            {demoMode ? "Local demo" : role === "admin" ? "Support admin" : "Support agent"}
          </span>
          <span className={styles.safetyLabel}>
            <span className={styles.safetyDot} />
            Synthetic data only
          </span>
        </div>
      </header>

      <div className={styles.content}>
        <section className={styles.heading}>
          <div>
            <p className={styles.eyebrow}>CUSTOMER SUPPORT · AI ASSISTANT</p>
            <h1>Resolve with confidence.</h1>
            <p className={styles.subtitle}>
              Verify a sample account, ground answers in support guidance, and
              keep a human in control of every real-world decision.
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
                <h2>Sample account</h2>
              </div>
              <span className={styles.sampleBadge}>DEMO</span>
            </div>

            <label className={styles.fieldLabel} htmlFor="sample-customer">
              Choose a synthetic customer
            </label>
            <select
              id="sample-customer"
              className={styles.select}
              value={customerId}
              onChange={(event) => resetForCustomer(event.target.value)}
              disabled={loading}
            >
              {CUSTOMERS.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.displayName} · {customer.businessName}
                </option>
              ))}
            </select>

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
              </div>
            </div>

            <div className={styles.contextDivider} />
            <p className={styles.sectionEyebrow}>ORCHESTRATION</p>
            <ol className={styles.toolList}>
              {[
                ["identity", "Identity check"],
                ["subscription", "Subscription tier"],
                ["contract", "Contract status"],
              ].map(([tool, label], index) => {
                const step = toolSteps.find((item) => item.tool === tool);
                return (
                  <li className={styles.toolItem} key={tool}>
                    <span
                      className={`${styles.toolNumber} ${
                        step?.status === "complete"
                          ? styles.toolNumberComplete
                          : step?.status === "failed"
                            ? styles.toolNumberFailed
                            : ""
                      }`}
                    >
                      {step?.status === "complete"
                        ? "✓"
                        : step?.status === "failed"
                          ? "!"
                          : index + 1}
                    </span>
                    <span className={styles.toolLabel}>
                      <strong>{label}</strong>
                      <small>
                        {step?.summary ??
                          (step?.status === "skipped"
                            ? "Awaiting verification"
                            : "Runs with each request")}
                      </small>
                    </span>
                    {step?.status === "running" && (
                      <span className={styles.spinner} aria-label="Running" />
                    )}
                  </li>
                );
              })}
            </ol>

            {demoMode && (
              <>
                <div className={styles.contextDivider} />
                <label className={styles.fieldLabel} htmlFor="failure-scenario">
                  Demo resilience scenario
                </label>
                <select
                  id="failure-scenario"
                  className={styles.select}
                  value={simulation}
                  onChange={(event) => setSimulation(event.target.value)}
                  disabled={loading}
                >
                  <option value="none">Normal request</option>
                  <option value="tool_failure">Simulate tool outage</option>
                  <option value="llm_timeout">Simulate model timeout</option>
                  <option value="llm_rate_limit">Simulate model rate limit</option>
                </select>
                <p className={styles.fieldHint}>
                  Failure controls are available only in the local development
                  demo.
                </p>
              </>
            )}

            <div className={styles.disclaimer}>
              <span aria-hidden="true">i</span>
              <p>
                These fixtures and policies are examples. No production customer
                records are read or changed.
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
                        <p>
                          {item.content}
                          {item.status === "streaming" && (
                            <span className={styles.cursor} aria-hidden="true" />
                          )}
                        </p>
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
                    <strong>Fallback active</strong>
                    <span>{fallbackMessage}</span>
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
                      disabled={!voiceSupported && !listening}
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
                    disabled={loading}
                  />
                  <button
                    className={styles.sendButton}
                    type="submit"
                    disabled={!input.trim() || loading}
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
                    <div>
                      <span>Latency</span>
                      <strong>{metrics.latencyMs ? `${metrics.latencyMs} ms` : "—"}</strong>
                    </div>
                    <div>
                      <span>Est. cost</span>
                      <strong>{formatCost(metrics.estimatedCostUsd)}</strong>
                    </div>
                    <div>
                      <span>Tokens in</span>
                      <strong>{metrics.inputTokens || "—"}</strong>
                    </div>
                    <div>
                      <span>Tokens out</span>
                      <strong>{metrics.outputTokens || "—"}</strong>
                    </div>
                  </div>

                  <div className={styles.traceSection}>
                    <div className={styles.traceTitle}>
                      <h3>Execution steps</h3>
                      <span>{toolSteps.length ? `${toolSteps.length} steps` : "Waiting"}</span>
                    </div>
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
                  </div>

                  <div className={styles.traceSection}>
                    <div className={styles.traceTitle}>
                      <h3>Grounding & retrieval</h3>
                      <span>{trace ? formatConfidence(trace.confidence) : "—"}</span>
                    </div>
                    {trace ? (
                      <>
                        <p className={styles.traceSubtext}>
                          {trace.grounding.verified
                            ? `Verified · threshold ${formatConfidence(trace.confidenceThreshold)}`
                            : "No sufficiently relevant policy match"}
                        </p>
                        <p className={styles.traceSource}>{trace.policySource}</p>
                        {trace.retrievedDocuments.length > 0 ? (
                          <ul className={styles.policyList}>
                            {trace.retrievedDocuments.map((document) => (
                              <li key={document.id}>
                                <span>{document.title}</span>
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
                  </div>

                  <div className={styles.traceSection}>
                    <div className={styles.traceTitle}>
                      <h3>Prompt trace</h3>
                      <span>{trace?.model ?? metrics.model}</span>
                    </div>
                    <ul className={styles.promptList}>
                      {(trace?.promptTrace ?? [
                        "Retrieved policy is the source of truth.",
                        "Account changes are simulations only.",
                        "Sensitive or uncertain requests escalate.",
                      ]).map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  {trace?.warning && (
                    <p className={styles.warningNote}>
                      Vector database unavailable; local policy fallback used.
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

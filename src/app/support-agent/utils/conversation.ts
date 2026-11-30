import type {
  ChatMessage,
  ChatTurn,
} from "../support-agent-console.types";
import { INITIAL_MESSAGE } from "../constants";

export function makeId() {
  return globalThis.crypto?.randomUUID?.() ?? `message-${Date.now()}-${Math.random()}`;
}

export function errorMessage(event: unknown) {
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

export async function fetchConversationHistory(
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

export function restoreConversationMessages(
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

import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export type SupportAgentConversationMessage = {
  role: "user" | "assistant";
  content: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseHistory(value: unknown): SupportAgentConversationMessage[] {
  if (!Array.isArray(value)) {
    throw new Error("The stored support conversation history is invalid.");
  }

  return value.map((item) => {
    if (
      !isRecord(item) ||
      (item.role !== "user" && item.role !== "assistant") ||
      typeof item.content !== "string"
    ) {
      throw new Error("The stored support conversation history is invalid.");
    }

    return { role: item.role, content: item.content };
  });
}

export async function beginSupportAgentTurn({
  userId,
  sessionId,
  workspaceId,
  message,
}: {
  userId: string;
  sessionId: string;
  workspaceId: string;
  message: string;
}) {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase.rpc("support_agent_begin_turn", {
    p_user_id: userId,
    p_auth_session_id: sessionId,
    p_workspace_id: workspaceId,
    p_message: message,
  });

  if (error) {
    console.error("Support-agent turn persistence failed:", error.code);
    throw new Error("The support conversation could not be saved.");
  }
  if (
    !isRecord(data) ||
    typeof data.conversation_id !== "string" ||
    typeof data.turn_number !== "number" ||
    !Number.isSafeInteger(data.turn_number)
  ) {
    throw new Error("The support conversation could not be initialized.");
  }

  return {
    conversationId: data.conversation_id,
    turnNumber: data.turn_number,
    history: parseHistory(data.history),
  };
}

export async function completeSupportAgentTurn({
  userId,
  sessionId,
  conversationId,
  turnNumber,
  answer,
  includeInModelContext,
}: {
  userId: string;
  sessionId: string;
  conversationId: string;
  turnNumber: number;
  answer: string;
  includeInModelContext: boolean;
}) {
  const supabase = createSupabaseAdminClient();
  const { error } = await supabase.rpc("support_agent_complete_turn", {
    p_user_id: userId,
    p_auth_session_id: sessionId,
    p_conversation_id: conversationId,
    p_turn_number: turnNumber,
    p_answer: answer,
    p_include_in_model_context: includeInModelContext,
  });

  if (error) {
    console.error("Support-agent reply persistence failed:", error.code);
    throw new Error("The support conversation reply could not be saved.");
  }
}

export async function getSupportAgentConversationHistory({
  userId,
  sessionId,
  workspaceId,
}: {
  userId: string;
  sessionId: string;
  workspaceId: string;
}) {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase.rpc("support_agent_get_history", {
    p_user_id: userId,
    p_auth_session_id: sessionId,
    p_workspace_id: workspaceId,
  });

  if (error) {
    console.error("Support-agent history lookup failed:", error.code);
    throw new Error("The support conversation history could not be loaded.");
  }

  return parseHistory(data);
}

export async function deleteSupportAgentSessionConversations({
  userId,
  sessionId,
}: {
  userId: string;
  sessionId: string;
}) {
  const supabase = createSupabaseAdminClient();
  const { error } = await supabase.rpc("support_agent_delete_session", {
    p_user_id: userId,
    p_auth_session_id: sessionId,
  });

  if (error) {
    console.error("Support-agent session deletion failed:", error.code);
    throw new Error("The support conversation history could not be cleared.");
  }
}

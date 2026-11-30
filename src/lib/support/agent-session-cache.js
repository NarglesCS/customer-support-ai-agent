"use strict";

const SESSION_CONTEXT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_SESSION_CONTEXTS = 2_000;
const sessionContexts = new Map();

function getSessionContextKey(userId, sessionId, workspaceId) {
  if (
    typeof userId !== "string" ||
    !userId ||
    typeof sessionId !== "string" ||
    !sessionId ||
    typeof workspaceId !== "string" ||
    !workspaceId
  ) {
    return null;
  }
  return JSON.stringify([userId, sessionId, workspaceId]);
}

function copySnapshot(snapshot) {
  return {
    subscription: snapshot.subscription
      ? {
          ...snapshot.subscription,
          add_ons: Array.isArray(snapshot.subscription.add_ons)
            ? [...snapshot.subscription.add_ons]
            : snapshot.subscription.add_ons,
        }
      : null,
    contract: snapshot.contract ? { ...snapshot.contract } : null,
  };
}

function pruneExpired(now) {
  for (const [key, entry] of sessionContexts) {
    if (entry.expiresAt <= now) sessionContexts.delete(key);
  }
}

function getSupportAgentSessionSnapshot(
  userId,
  sessionId,
  workspaceId,
  now = Date.now(),
) {
  const key = getSessionContextKey(userId, sessionId, workspaceId);
  if (!key) return null;
  const entry = sessionContexts.get(key);
  if (!entry || entry.expiresAt <= now) {
    sessionContexts.delete(key);
    return null;
  }

  sessionContexts.delete(key);
  sessionContexts.set(key, {
    ...entry,
    expiresAt: now + SESSION_CONTEXT_TTL_MS,
  });
  return copySnapshot(entry.snapshot);
}

function setSupportAgentSessionSnapshot(
  userId,
  sessionId,
  workspaceId,
  snapshot,
  now = Date.now(),
) {
  const key = getSessionContextKey(userId, sessionId, workspaceId);
  if (!key) return;

  pruneExpired(now);
  sessionContexts.delete(key);
  while (sessionContexts.size >= MAX_SESSION_CONTEXTS) {
    const oldestKey = sessionContexts.keys().next().value;
    if (oldestKey === undefined) break;
    sessionContexts.delete(oldestKey);
  }
  sessionContexts.set(key, {
    userId,
    sessionId,
    snapshot: copySnapshot(snapshot),
    expiresAt: now + SESSION_CONTEXT_TTL_MS,
  });
}

function clearSupportAgentSessionSnapshots(userId, sessionId) {
  for (const [key, entry] of sessionContexts) {
    if (entry.userId === userId && entry.sessionId === sessionId) {
      sessionContexts.delete(key);
    }
  }
}

module.exports = {
  clearSupportAgentSessionSnapshots,
  getSupportAgentSessionSnapshot,
  setSupportAgentSessionSnapshot,
};

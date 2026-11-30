"use strict";

const { createHash } = require("node:crypto");

function createSupportAgentProfileId(userId, workspaceId) {
  if (
    typeof userId !== "string" ||
    !userId ||
    typeof workspaceId !== "string" ||
    !workspaceId
  ) {
    throw new Error("A verified user and workspace are required.");
  }
  const digest = createHash("sha256")
    .update(`${userId}\0${workspaceId}`)
    .digest("hex")
    .slice(0, 20);
  return `workspace-${digest}`;
}

function createSupportAgentProfile(userId, membership, subscription, index) {
  if (
    !membership ||
    typeof membership.workspace_id !== "string" ||
    typeof membership.role !== "string"
  ) {
    throw new Error("The authenticated workspace membership is invalid.");
  }

  if (
    subscription &&
    ((subscription.plan_tier !== null &&
      typeof subscription.plan_tier !== "string") ||
      (subscription.status !== null && typeof subscription.status !== "string") ||
      (subscription.seat_limit !== null &&
        !Number.isInteger(subscription.seat_limit)) ||
      (subscription.add_ons !== null &&
        (!Array.isArray(subscription.add_ons) ||
          subscription.add_ons.some((value) => typeof value !== "string"))))
  ) {
    throw new Error("The workspace subscription record is invalid.");
  }

  return {
    id: createSupportAgentProfileId(userId, membership.workspace_id),
    displayName: `Workspace ${index + 1}`,
    businessName: "Fairwind workspace",
    tier: subscription?.plan_tier ?? null,
    subscriptionStatus: subscription?.status ?? null,
    seatLimit: subscription?.seat_limit ?? null,
    addOns: subscription?.add_ons ? [...subscription.add_ons] : [],
    verified: true,
    workspaceRole: membership.role,
    source: "authenticated",
    workspaceId: membership.workspace_id,
  };
}

function toPublicSupportAgentProfile(profile) {
  return {
    id: profile.id,
    displayName: profile.displayName,
    businessName: profile.businessName,
    tier: profile.tier,
    subscriptionStatus: profile.subscriptionStatus,
    seatLimit: profile.seatLimit,
    addOns: profile.addOns,
  };
}

module.exports = {
  createSupportAgentProfile,
  createSupportAgentProfileId,
  toPublicSupportAgentProfile,
};

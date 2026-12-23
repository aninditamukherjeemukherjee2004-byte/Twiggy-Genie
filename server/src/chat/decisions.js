import { randomUUID } from "node:crypto";

/**
 * Process an explicit user decision (accept or decline) against a pending approval or challenge.
 */
export async function handleDecision({ conversation, decision, mcpClient, emit }) {
  const pending = conversation.pendingAction;
  if (!pending || pending.pendingActionId !== decision.pending_action_id) {
    emit("error", {
      code: "INVALID_PENDING_ACTION",
      safe_message: "Pending action is missing or superseded.",
      retryable: false,
      recovery_action: "Request a fresh order preview before confirming.",
    });
    return;
  }

  if (decision.choice === "decline") {
    conversation.pendingAction = null;
    emit("message", {
      text: "Order confirmation declined. Your cart remains open for edits.",
      grounded: true,
    });
    return;
  }

  const placeArgs =
    pending.type === "challenge"
      ? {
          confirmation_id: pending.confirmationId,
          operation_id: decision.event_id,
          challenge_response: {
            challenge_id: pending.challengeId,
            event_id: decision.event_id,
            choice: "accept",
          },
        }
      : {
          confirmation_id: pending.confirmationId,
          operation_id: decision.event_id,
        };

  emit("progress", { step: "placing_order" });
  const result = await mcpClient.callTool({ name: "place_order", arguments: placeArgs });
  emit("tool_summary", {
    tool: "place_order",
    ok: !result.isError,
    status: result.isError ? result.structuredContent?.code : "ok",
  });

  if (result.isError) {
    conversation.pendingAction = null;
    emit("error", result.structuredContent);
    return;
  }

  const body = result.structuredContent;
  if (body?.code === "HIGH_VALUE_CONFIRMATION_REQUIRED") {
    const nextActionId = randomUUID();
    conversation.pendingAction = {
      pendingActionId: nextActionId,
      type: "challenge",
      confirmationId: pending.confirmationId,
      challengeId: body.challenge_id,
      amount: body.amount,
      expiresAt: new Date(body.expires_at),
    };
    emit("decision_request", {
      pending_action_id: nextActionId,
      kind: "challenge",
      challenge: body,
      expected_turn_version: conversation.turnVersion,
    });
    emit("message", {
      text: `This order totals INR ${body.amount}, which exceeds the high-value threshold. Please confirm again to place it.`,
      grounded: true,
    });
    return;
  }

  conversation.pendingAction = null;
  emit("snapshot", { kind: "order", order: body }, body.status_version);
  emit("message", {
    text: `Order ${body.order_id} placed for INR ${body.total} (ETA ${body.eta_minutes} min).`,
    grounded: true,
  });
}

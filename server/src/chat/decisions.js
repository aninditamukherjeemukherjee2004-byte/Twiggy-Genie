import { randomUUID } from "node:crypto";
import { localize } from "./language.js";

/**
 * Process an explicit user decision (accept or decline) against a pending approval or challenge.
 */
export async function handleDecision({ conversation, decision, mcpClient, emit, language }) {
  const pending = conversation.pendingAction;
  if (!pending || pending.pendingActionId !== decision.pending_action_id) {
    emit("error", {
      code: "INVALID_PENDING_ACTION",
      safe_message: localize(
        language,
        "Pending action is missing or superseded.",
        "इस order preview की confirmation अब valid नहीं है। नया preview खोलें।"
      ),
      retryable: false,
      recovery_action: "Request a fresh order preview before confirming.",
    });
    return;
  }

  if (decision.choice === "decline") {
    conversation.pendingAction = null;
    emit("message", {
      text: localize(
        language,
        "No worries — I didn't place the order. Your cart is still right there whenever you want to tweak it!",
        "कोई बात नहीं — order place नहीं किया। आपका cart अभी भी तैयार है, आप कभी भी बदलाव कर सकते हैं।"
      ),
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
      text: localize(
        language,
        `This order totals INR ${body.amount}, which exceeds the high-value threshold. Please confirm again to place it.`,
        `Order का total ${body.amount} रुपये है। Order place करने के लिए एक बार फिर confirm करें।`
      ),
      grounded: true,
    });
    return;
  }

  conversation.pendingAction = null;
  emit("snapshot", { kind: "order", order: body }, body.status_version);
  emit("message", {
    text: localize(
      language,
      `Your order is placed! Total is ₹${body.total} with an estimated delivery of ~${body.eta_minutes} min — you can follow every step live below.`,
      `आपका order place हो गया है! Total ₹${body.total} है और delivery लगभग ${body.eta_minutes} मिनट में हो जाएगी।`
    ),
    grounded: true,
  });
}

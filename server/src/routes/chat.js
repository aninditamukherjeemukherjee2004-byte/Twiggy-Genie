import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { handleMessageTurn, createGenieMcpClient } from "../chat/controller.js";
import { handleDecision } from "../chat/decisions.js";
import { createEventStream } from "../chat/events.js";
import { authenticate } from "../middleware/auth.js";
import { Conversation } from "../models/index.js";
import { detectReplyLanguage } from "../chat/language.js";

const idText = z.string().trim().min(1).max(128);

const decisionSchema = z.strictObject({
  event_id: idText,
  pending_action_id: idText,
  expected_turn_version: z.int().nonnegative(),
  choice: z.enum(["accept", "decline"]),
});

const turnSchema = z
  .strictObject({
    conversation_id: idText.optional(),
    turn_id: idText,
    expected_turn_version: z.int().nonnegative(),
    message: z.string().trim().min(1).max(2000).optional(),
    decision: decisionSchema.optional(),
    language: z.enum(["en", "hinglish"]).optional(),
  })
  .refine((t) => Boolean(t.message) !== Boolean(t.decision), {
    message: "Provide exactly one of message or decision",
  });

/**
 * Create Express routes for Genie streaming chat and turn replay.
 */
export function chatRoutes(tokenService, sessionService, allowedOrigin, settings) {
  const router = Router();
  const requireAuth = authenticate(tokenService, sessionService, allowedOrigin);

  router.post("/chat/stream", requireAuth, async (req, res) => {
    const input = turnSchema.parse(req.body);
    const language = input.language ?? detectReplyLanguage(input.message);
    const user = res.locals.user;
    const requestId = res.locals.requestId ?? randomUUID();

    let conversation;
    if (input.conversation_id) {
      conversation = await Conversation.findOne({
        conversationId: input.conversation_id,
        userId: user._id,
      });
      if (!conversation) {
        res.status(404).json({
          code: "CONVERSATION_NOT_FOUND",
          safe_message: "Conversation not found",
          retryable: false,
          request_id: requestId,
          recovery_action: "Start a new conversation.",
        });
        return;
      }
    } else {
      conversation = await Conversation.create({ userId: user._id });
    }

    const existingTurn = conversation.turns.find((t) => t.turnId === input.turn_id);
    if (existingTurn) {
      res.set({
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      });
      for (const evt of existingTurn.events) {
        const envelope = {
          conversation_id: conversation.conversationId,
          turn_id: existingTurn.turnId,
          sequence: evt.sequence,
          event_type: evt.eventType,
          request_id: requestId,
          ...(evt.aggregateRevision !== undefined
            ? { aggregate_revision: evt.aggregateRevision }
            : {}),
          payload: evt.payload,
        };
        res.write(`event: ${evt.eventType}\ndata: ${JSON.stringify(envelope)}\n\n`);
      }
      res.end();
      return;
    }

    if (conversation.turnVersion !== input.expected_turn_version) {
      res.status(409).json({
        code: "TURN_VERSION_CONFLICT",
        safe_message: "Conversation turn version conflict",
        retryable: false,
        request_id: requestId,
        recovery_action: "Refresh conversation state and retry.",
        current_version: conversation.turnVersion,
      });
      return;
    }

    const turnRecord = {
      turnId: input.turn_id,
      turnVersion: conversation.turnVersion,
      role: input.decision ? "decision" : "user",
      ...(input.message ? { message: input.message } : {}),
      events: [],
    };
    conversation.turns.push(turnRecord);
    conversation.turnVersion += 1;
    await conversation.save();

    const savedTurn = conversation.turns[conversation.turns.length - 1];

    res.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    });

    const { emit: emitEvent } = createEventStream({
      res,
      conversation,
      turnRecord: savedTurn,
      requestId,
    });
    const emit = (type, payload, revision) => {
      if (type === "error" && language === "hinglish") {
        emitEvent(
          type,
          {
            ...payload,
            language,
            safe_message:
              "Genie अभी request पूरी नहीं कर पाया। नीचे details देखें। " + payload.safe_message,
          },
          revision
        );
      } else {
        emitEvent(
          type,
          type === "message" || type === "error" ? { ...payload, language } : payload,
          revision
        );
      }
    };

    emit(
      "turn_receipt",
      {
        conversation_id: conversation.conversationId,
        turn_id: input.turn_id,
        turn_version: conversation.turnVersion,
      },
      conversation.turnVersion
    );

    try {
      if (input.decision) {
        const { mcpClient, close } = await createGenieMcpClient({ user, requestId, settings });
        try {
          await handleDecision({
            conversation,
            decision: input.decision,
            mcpClient,
            emit,
            language,
          });
        } finally {
          await close();
        }
      } else {
        await handleMessageTurn({
          user,
          conversation,
          message: input.message,
          requestId,
          settings,
          emit,
          language,
        });
      }
    } catch (err) {
      emit("error", {
        code: typeof err?.code === "string" ? err.code : "CHAT_ERROR",
        safe_message: err?.message ?? "Request failed",
        retryable: false,
        request_id: requestId,
        recovery_action: "Retry or refresh state.",
      });
    }

    savedTurn.completedAt = new Date();
    emit("done", { turn_version: conversation.turnVersion }, conversation.turnVersion);
    try {
      await conversation.save();
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  router.get("/conversations/:id/turns/:turnId", requireAuth, async (req, res) => {
    const conversationId = idText.parse(req.params.id);
    const turnId = idText.parse(req.params.turnId);
    const afterSeq = req.query.after_sequence ? Number(req.query.after_sequence) : 0;

    const conversation = await Conversation.findOne({
      conversationId,
      userId: res.locals.user._id,
    });
    const turn = conversation?.turns.find((t) => t.turnId === turnId);
    if (!turn) {
      res.status(404).json({
        code: "TURN_NOT_FOUND",
        safe_message: "Conversation turn not found",
        retryable: false,
        request_id: res.locals.requestId,
        recovery_action: "Refresh conversation.",
      });
      return;
    }

    res.json({
      conversation_id: conversation.conversationId,
      turn_id: turn.turnId,
      turn_version: conversation.turnVersion,
      completed: Boolean(turn.completedAt),
      events: turn.events.filter((e) => e.sequence > afterSeq),
    });
  });

  return router;
}

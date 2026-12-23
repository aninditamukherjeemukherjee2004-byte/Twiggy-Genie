/**
 * Create an SSE event emitter that persists each event onto the turn record
 * and flushes a typed envelope to the HTTP response stream.
 */
export function createEventStream({ res, conversation, turnRecord, requestId }) {
  function emit(eventType, payload, aggregateRevision) {
    const sequence = turnRecord.events.length + 1;
    const envelope = {
      conversation_id: conversation.conversationId,
      turn_id: turnRecord.turnId,
      sequence,
      event_type: eventType,
      request_id: requestId,
      ...(aggregateRevision !== undefined ? { aggregate_revision: aggregateRevision } : {}),
      payload,
    };

    turnRecord.events.push({
      sequence,
      eventType,
      ...(aggregateRevision !== undefined ? { aggregateRevision } : {}),
      payload,
      at: new Date(),
    });

    if (!res.writableEnded) {
      res.write(`event: ${eventType}\ndata: ${JSON.stringify(envelope)}\n\n`);
    }
    return envelope;
  }

  return { emit };
}

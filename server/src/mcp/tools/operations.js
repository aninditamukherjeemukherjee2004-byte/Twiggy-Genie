import { Confirmation, OperationReceipt, Order } from "../../models/index.js";
import { getOperationSchema, getOperationShape } from "../schemas/operations.js";

/**
 * Register operation and confirmation recovery MCP tools.
 * @param {import("@modelcontextprotocol/sdk/server/mcp.js").McpServer} server
 * @param {{ user: object, wrap: Function }} ctx
 */
export function registerOperationTools(server, { user, wrap }) {
  server.registerTool(
    "get_operation",
    {
      description: "Recover the outcome of an operation_id or confirmation_id.",
      inputSchema: getOperationShape,
    },
    wrap(getOperationSchema, async (args) => {
      if (args.operation_id) {
        const receipt = await OperationReceipt.findOne({
          userId: user._id,
          operationId: args.operation_id,
        });
        if (!receipt) {
          throw Object.assign(new Error("Operation not found"), {
            status: 404,
            code: "OPERATION_NOT_FOUND",
            recoveryAction: "Check the operation_id or reload cart/orders.",
          });
        }
        return {
          operation_id: receipt.operationId,
          status: receipt.status,
          updated_at: receipt.updatedAt.toISOString(),
          result: receipt.result,
        };
      }

      const conf = await Confirmation.findOne({
        userId: user._id,
        confirmationId: args.confirmation_id,
      });
      if (!conf) {
        throw Object.assign(new Error("Confirmation not found"), {
          status: 404,
          code: "CONFIRMATION_NOT_FOUND",
          recoveryAction: "Check order history or create a new preview.",
        });
      }
      if (conf.consumedAt) {
        const order = await Order.findOne({
          userId: user._id,
          confirmationId: conf.confirmationId,
        });
        return {
          confirmation_id: conf.confirmationId,
          status: "committed",
          ...(order ? { order_id: order.orderId } : {}),
        };
      }
      if (conf.expiresAt <= new Date()) {
        return {
          confirmation_id: conf.confirmationId,
          status: "rejected",
          reason: "PREVIEW_EXPIRED",
        };
      }
      return {
        confirmation_id: conf.confirmationId,
        status: conf.stage === "awaiting_challenge" ? "awaiting_challenge" : "pending",
      };
    })
  );
}

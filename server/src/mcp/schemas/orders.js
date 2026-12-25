import { z } from "zod";
import { idText } from "./common.js";

export const previewShape = {
  expected_cart_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

export const placeShape = {
  confirmation_id: idText,
  operation_id: idText.optional(),
  challenge_response: z
    .strictObject({
      challenge_id: idText,
      event_id: idText,
      choice: z.literal("accept"),
    })
    .optional(),
};

export const trackShape = {
  order_id: idText,
};

export const cancelShape = {
  order_id: idText,
  expected_status_version: z.int().nonnegative().optional(),
  operation_id: idText.optional(),
};

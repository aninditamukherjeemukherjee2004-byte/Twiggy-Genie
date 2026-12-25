import { z } from "zod";
import { idText } from "./common.js";

export const getOperationShape = {
  operation_id: idText.optional(),
  confirmation_id: idText.optional(),
};

export const getOperationSchema = z
  .strictObject(getOperationShape)
  .refine((v) => Boolean(v.operation_id) !== Boolean(v.confirmation_id), {
    message: "Provide exactly one of operation_id or confirmation_id",
  });

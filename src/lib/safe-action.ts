import { headers } from "next/headers";
import { createSafeActionClient } from "next-safe-action";
import { TransitError } from "@/lib/errors";
import {
  ACTION_RATE,
  clientIpFromHeaders,
  rateLimit,
} from "@/lib/rate-limit";

export const actionClient = createSafeActionClient({
  defaultValidationErrorsShape: "flattened",
  handleServerError(error) {
    if (error instanceof TransitError) {
      return error.message;
    }
    console.error(error);
    return "Something went wrong";
  },
}).use(async ({ next }) => {
  const headerList = await headers();
  const ip = clientIpFromHeaders(headerList);
  const limited = rateLimit(`action:${ip}`, ACTION_RATE);
  if (!limited.ok) {
    throw new TransitError("errors.rateLimited");
  }
  return next();
});

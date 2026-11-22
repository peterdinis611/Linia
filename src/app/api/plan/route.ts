import { TransitError } from "@/lib/errors";
import { allowMotisPeeks, planTimeoutMs } from "@/lib/motis-load";
import { loadCachedPlan, serverPlanCacheKey } from "@/lib/plan-cache";
import {
  clientIpFromHeaders,
  PLAN_RATE,
  rateLimit,
  rateLimitHeaders,
} from "@/lib/rate-limit";
import { planJourneyInputSchema, planResponseSchema } from "@/lib/schemas";
import { isAbortError } from "@/lib/transit/client";
import { executePlan } from "@/lib/transit/execute-plan";

export const runtime = "nodejs";

function mergeSignals(signals: AbortSignal[]) {
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any(signals);
  }
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener(
      "abort",
      () => controller.abort(signal.reason),
      { once: true },
    );
  }
  return controller.signal;
}

export async function POST(request: Request) {
  const ip = clientIpFromHeaders(request.headers);
  const limited = rateLimit(`plan:${ip}`, PLAN_RATE);
  if (!limited.ok) {
    return Response.json(
      { error: "errors.rateLimited" },
      { status: 429, headers: rateLimitHeaders(limited) },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = planJourneyInputSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return Response.json(
      { error: issue?.message ?? "Invalid input" },
      { status: 400 },
    );
  }

  const timeoutMs = planTimeoutMs();
  const timeout =
    typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
  const signal = timeout
    ? mergeSignals([request.signal, timeout])
    : request.signal;

  try {
    const key = serverPlanCacheKey(parsed.data);
    const data = await loadCachedPlan(
      key,
      () =>
        executePlan(parsed.data, {
          signal,
          allowPeeks: allowMotisPeeks(),
        }),
      { fresh: parsed.data.fresh },
    );
    return Response.json(planResponseSchema.parse(data), {
      headers: {
        "X-RateLimit-Limit": String(limited.limit),
        "X-RateLimit-Remaining": String(limited.remaining),
      },
    });
  } catch (error) {
    if (isAbortError(error) || request.signal.aborted || signal.aborted) {
      return new Response(null, { status: 499 });
    }
    const message =
      error instanceof TransitError
        ? error.message
        : error instanceof Error
          ? error.message
          : "errors.searchFailed";
    const status = message.startsWith("validation.") ? 400 : 502;
    return Response.json({ error: message }, { status });
  }
}

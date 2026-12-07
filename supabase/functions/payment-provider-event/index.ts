import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const jsonHeaders = { "content-type": "application/json; charset=utf-8" };
const MAX_BODY_BYTES = 16_384;

function safeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

function respond(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

function boundedString(value: unknown, maxLength: number, allowNull = false): value is string | null {
  if (value === null && allowNull) return true;
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return respond(405, { error: "Method not allowed" });

  const expectedToken = Deno.env.get("MEURUCA_PAYMENT_EVENT_GATEWAY_TOKEN");
  const suppliedToken = req.headers.get("x-meuruca-event-token") ?? "";
  if (!expectedToken || !safeEqual(suppliedToken, expectedToken)) {
    return respond(401, { error: "Unauthorised event gateway" });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return respond(503, { error: "Payment event receiver is not configured" });
  }

  const declaredLength = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return respond(413, { error: "Event payload too large" });
  }

  let body: Record<string, unknown>;
  try {
    const rawBody = await req.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
      return respond(413, { error: "Event payload too large" });
    }
    const parsed: unknown = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return respond(400, { error: "Invalid event object" });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return respond(400, { error: "Invalid JSON body" });
  }

  const provider = body.provider;
  const providerEventId = body.provider_event_id;
  const internalReference = body.internal_reference;
  const providerTransactionId = body.provider_transaction_id;
  const status = body.status;
  const amount = body.amount;
  const externalReference = body.external_reference;
  const failureCode = body.failure_code;

  if (
    provider !== "mpesa" ||
    !boundedString(providerEventId, 256) ||
    !boundedString(internalReference, 160) ||
    typeof status !== "string" ||
    !["pending", "succeeded", "failed", "expired", "reversed"].includes(status) ||
    typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 ||
    !(providerTransactionId === undefined || providerTransactionId === null || boundedString(providerTransactionId, 256)) ||
    !(externalReference === undefined || externalReference === null || boundedString(externalReference, 256)) ||
    !(failureCode === undefined || failureCode === null || boundedString(failureCode, 128)) ||
    (["succeeded", "reversed"].includes(status) && !boundedString(providerTransactionId, 256))
  ) {
    return respond(400, { error: "Invalid provider event fields" });
  }

  const client = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await client.rpc("apply_payment_provider_event", {
    p_provider: "mpesa",
    p_provider_event_id: providerEventId,
    p_internal_reference: internalReference,
    p_provider_transaction_id: typeof providerTransactionId === "string" ? providerTransactionId : null,
    p_status: status,
    p_amount: amount,
    p_external_reference: typeof externalReference === "string" ? externalReference : null,
    p_failure_code: typeof failureCode === "string" ? failureCode : null,
  });

  if (error) {
    // Do not return database internals or secrets to the caller.
    return respond(409, { error: "Provider event rejected", code: error.code ?? "PAYMENT_EVENT_REJECTED" });
  }

  return respond(200, { accepted: true, result: data?.[0] ?? null });
});

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

type PaymentStatus = "created" | "pending" | "succeeded" | "failed" | "expired" | "reversed" | "indeterminate";
type Candidate = {
  payment_transaction_id: string;
  organization_id: string;
  provider: "mpesa";
  direction: "collection" | "payout";
  status: PaymentStatus;
  amount: number;
  internal_reference: string;
  provider_transaction_id: string | null;
  updated_at: string;
};
type QueryResult = {
  event_id: string;
  status: "pending" | "succeeded" | "failed" | "expired" | "reversed";
  amount: number;
  provider_transaction_id: string | null;
  external_reference?: string | null;
  failure_code?: string | null;
};

const headers = { "content-type": "application/json; charset=utf-8" };
const allowedStatuses = new Set(["pending", "succeeded", "failed", "expired", "reversed"]);

function respond(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers });
}
function safeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}
function validQueryResult(value: unknown): value is QueryResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return typeof v.event_id === "string" && v.event_id.length > 0 && v.event_id.length <= 256
    && typeof v.status === "string" && allowedStatuses.has(v.status)
    && typeof v.amount === "number" && Number.isFinite(v.amount) && v.amount > 0
    && (v.provider_transaction_id === null || (typeof v.provider_transaction_id === "string" && v.provider_transaction_id.trim().length > 0 && v.provider_transaction_id.length <= 256))
    && (v.external_reference === undefined || v.external_reference === null || (typeof v.external_reference === "string" && v.external_reference.length <= 256))
    && (v.failure_code === undefined || v.failure_code === null || (typeof v.failure_code === "string" && v.failure_code.length <= 128))
    && (!["succeeded", "reversed"].includes(String(v.status)) ||
      (typeof v.provider_transaction_id === "string" && v.provider_transaction_id.trim().length > 0));
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return respond(405, { error: "Method not allowed" });

  const workerToken = Deno.env.get("MEURUCA_RECONCILIATION_WORKER_TOKEN") ?? "";
  const suppliedToken = req.headers.get("x-meuruca-worker-token") ?? "";
  if (!workerToken || !safeEqual(workerToken, suppliedToken)) {
    return respond(401, { error: "Unauthorised reconciliation worker" });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const adapterUrl = Deno.env.get("MEURUCA_MPESA_QUERY_ADAPTER_URL");
  const adapterToken = Deno.env.get("MEURUCA_MPESA_QUERY_ADAPTER_TOKEN");
  if (!supabaseUrl || !serviceRoleKey || !adapterUrl || !adapterToken) {
    return respond(503, { error: "Reconciliation adapter is not configured" });
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(adapterUrl);
    if (parsedUrl.protocol !== "https:" || parsedUrl.username || parsedUrl.password) {
      return respond(503, { error: "Query adapter must use a valid HTTPS URL" });
    }
  } catch {
    return respond(503, { error: "Query adapter URL is invalid" });
  }

  const client = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: candidates, error: candidateError } = await client.rpc(
    "list_payment_reconciliation_candidates",
    { p_min_age_seconds: 300, p_limit: 100 },
  );
  if (candidateError) return respond(500, { error: "Unable to load reconciliation candidates" });

  const results: Array<Record<string, unknown>> = [];
  for (const candidate of (candidates ?? []) as Candidate[]) {
    try {
      // Query only. This endpoint must never initiate or resubmit a payment.
      const adapterResponse = await fetch(parsedUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: 'Bearer ' + adapterToken,
        },
        body: JSON.stringify({
          provider: candidate.provider,
          direction: candidate.direction,
          internal_reference: candidate.internal_reference,
          provider_transaction_id: candidate.provider_transaction_id,
          amount: candidate.amount,
          currency: "MZN",
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!adapterResponse.ok) {
        results.push({ payment_transaction_id: candidate.payment_transaction_id, outcome: "query_failed" });
        continue;
      }

      const declaredLength = Number(adapterResponse.headers.get("content-length") ?? "0");
      if (Number.isFinite(declaredLength) && declaredLength > 16384) {
        results.push({ payment_transaction_id: candidate.payment_transaction_id, outcome: "adapter_response_too_large" });
        continue;
      }
      const rawPayload = await adapterResponse.text();
      if (new TextEncoder().encode(rawPayload).byteLength > 16384) {
        results.push({ payment_transaction_id: candidate.payment_transaction_id, outcome: "adapter_response_too_large" });
        continue;
      }
      let payload: unknown;
      try {
        payload = JSON.parse(rawPayload);
      } catch {
        results.push({ payment_transaction_id: candidate.payment_transaction_id, outcome: "invalid_adapter_response" });
        continue;
      }
      if (!validQueryResult(payload)) {
        results.push({ payment_transaction_id: candidate.payment_transaction_id, outcome: "invalid_adapter_response" });
        continue;
      }
      if (payload.amount !== Number(candidate.amount)) {
        results.push({ payment_transaction_id: candidate.payment_transaction_id, outcome: "amount_mismatch" });
        continue;
      }
      if (candidate.provider_transaction_id && payload.provider_transaction_id
          && candidate.provider_transaction_id !== payload.provider_transaction_id) {
        results.push({ payment_transaction_id: candidate.payment_transaction_id, outcome: "provider_reference_mismatch" });
        continue;
      }
      if (payload.status === candidate.status) {
        results.push({ payment_transaction_id: candidate.payment_transaction_id, outcome: "unchanged" });
        continue;
      }

      const { data, error } = await client.rpc("apply_payment_provider_event", {
        p_provider: "mpesa",
        p_provider_event_id: payload.event_id,
        p_internal_reference: candidate.internal_reference,
        p_provider_transaction_id: payload.provider_transaction_id,
        p_status: payload.status,
        p_amount: payload.amount,
        p_external_reference: payload.external_reference ?? null,
        p_failure_code: payload.failure_code ?? null,
      });
      results.push({
        payment_transaction_id: candidate.payment_transaction_id,
        outcome: error ? "result_rejected" : "updated",
        result: error ? undefined : data?.[0] ?? null,
      });
    } catch {
      results.push({ payment_transaction_id: candidate.payment_transaction_id, outcome: "query_error" });
    }
  }

  const counts = results.reduce<Record<string, number>>((acc, item) => {
    const key = String(item.outcome ?? "unknown");
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});
  return respond(200, { processed: results.length, counts, results });
});

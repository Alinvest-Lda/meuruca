import type { SupabaseClient } from "@supabase/supabase-js";
import { enqueueOfflineOperation } from "./offline-queue";
import { createSupabaseOfflineSyncTransport } from "./supabase-offline-transport";

export type FleetOfflineCreateOperation =
  | "vehicle.create" | "driver.create" | "assignment.create"
  | "activity.create" | "maintenance.create" | "fuel.create" | "incident.create";

export type FleetCreateSaveResult =
  | { status: "synced"; idempotencyKey: string }
  | { status: "queued"; idempotencyKey: string };

export function isTransientNetworkError(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; message?: unknown; code?: unknown };
  const message = typeof candidate.message === "string" ? candidate.message.toLowerCase() : "";
  const name = typeof candidate.name === "string" ? candidate.name.toLowerCase() : "";
  const code = typeof candidate.code === "string" ? candidate.code.toLowerCase() : "";
  if (name === "aborterror" || code === "aborted") return false;
  return name === "networkerror"
    || /network request failed|failed to fetch|networkerror|load failed|fetch failed|connection is offline|network unavailable/.test(message);
}

function newIdempotencyKey(): string {
  const random = Math.random().toString(36).slice(2, 14).padEnd(12, "0");
  return `fleet-${Date.now().toString(36)}-${random}`;
}

/**
 * All offline-capable creates go through the same server idempotency key.
 * If the response is lost after the server committed, replaying the queued
 * command returns the original row instead of creating a duplicate.
 */
export async function saveFleetCreate(
  client: SupabaseClient,
  input: {
    organizationId: string;
    operation: FleetOfflineCreateOperation;
    payload: Record<string, unknown>;
  },
): Promise<FleetCreateSaveResult> {
  if (!input.organizationId.trim()) throw new Error("A organização é obrigatória.");
  const idempotencyKey = newIdempotencyKey();
  try {
    await createSupabaseOfflineSyncTransport(client).send({
      organizationId: input.organizationId,
      operation: input.operation,
      payload: input.payload,
      idempotencyKey,
    });
    return { status: "synced", idempotencyKey };
  } catch (error) {
    if (!isTransientNetworkError(error)) throw error;
    await enqueueOfflineOperation({
      idempotencyKey,
      organizationId: input.organizationId,
      operation: input.operation,
      payload: input.payload,
    });
    return { status: "queued", idempotencyKey };
  }
}

import type { SupabaseClient } from "@supabase/supabase-js";
import { enqueueOfflineOperation } from "./offline-queue";
import { createSupabaseOfflineSyncTransport } from "./supabase-offline-transport";

export type FleetOfflineCreateOperation =
  | "vehicle.create" | "driver.create" | "assignment.create"
  | "activity.create" | "maintenance.create" | "fuel.create" | "incident.create";

export type FleetCreateSaveResult =
  | { status: "synced"; idempotencyKey: string }
  | { status: "queued"; idempotencyKey: string };

import { isTransientNetworkError } from "./network-error";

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
    actorId: string;
    operation: FleetOfflineCreateOperation;
    payload: Record<string, unknown>;
  },
): Promise<FleetCreateSaveResult> {
  if (!input.organizationId.trim()) throw new Error("A organização é obrigatória.");
  if (!input.actorId.trim()) throw new Error("A identidade do utilizador é obrigatória.");
  const { data: authData, error: authError } = await client.auth.getSession();
  if (authError) throw authError;
  if (!authData.session?.user || authData.session.user.id !== input.actorId) {
    throw new Error("A sessão mudou. Actualize a página antes de guardar a operação.");
  }
  const idempotencyKey = newIdempotencyKey();
  try {
    await createSupabaseOfflineSyncTransport(client, input.actorId).send({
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
      actorId: input.actorId,
      operation: input.operation,
      payload: input.payload,
    });
    return { status: "queued", idempotencyKey };
  }
}

import type { SupabaseClient } from "@supabase/supabase-js";
import { OfflineSyncPermanentError } from "./offline-sync-error";
import type { OfflineSyncTransport } from "./offline-sync";

type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

const SUPPORTED_OPERATIONS = new Set([
  "vehicle.create",
  "driver.create",
  "assignment.create",
  "activity.create",
  "maintenance.create",
  "fuel.create",
  "incident.create",
]);

/**
 * Adapts the local queue to the authenticated, server-side idempotent RPC.
 * Payloads use the RPC's documented snake_case allowlist. Authorization is
 * always decided by the server from the current Supabase session.
 */
export function createSupabaseOfflineSyncTransport(
  client: SupabaseClient,
  expectedActorId: string,
): OfflineSyncTransport {
  if (!expectedActorId.trim()) throw new Error("A identidade do utilizador é obrigatória.");
  return {
    async send(input) {
      if (!SUPPORTED_OPERATIONS.has(input.operation)) {
        throw new Error(`Operação offline não suportada: ${input.operation}`);
      }
      if (!input.organizationId.trim() || !input.idempotencyKey.trim()) {
        throw new Error("A organização e a chave idempotente são obrigatórias.");
      }
      const { data: authData, error: authError } = await client.auth.getSession();
      if (authError) throw authError;
      if (!authData.session?.user || authData.session.user.id !== expectedActorId) {
        throw new Error("A sessão mudou durante a sincronização; a operação foi protegida.");
      }
      const { data, error } = await client.rpc("sync_fleet_operation", {
        p_organization_id: input.organizationId,
        p_actor_id: expectedActorId,
        p_operation: input.operation,
        p_payload: input.payload as Json,
        p_idempotency_key: input.idempotencyKey,
      });
      if (error) {
        const message = error.message || "Falha na sincronização remota.";
        // Authorization, invalid input/state and idempotency collisions cannot
        // be fixed by retrying the same command.
        if (["42501", "22023", "23505", "23514", "22P02"].includes(error.code)) {
          throw new OfflineSyncPermanentError(message);
        }
        throw new Error(message);
      }
      if (!data || typeof data !== "object" || Array.isArray(data) || !("id" in data)) {
        throw new Error("O servidor não confirmou o registo sincronizado.");
      }
    },
  };
}

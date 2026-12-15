import type * as SQLite from "expo-sqlite";
import type { FleetDocument } from "./fleet-documents";

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function database(): Promise<SQLite.SQLiteDatabase> {
  const SQLite = await import("expo-sqlite");
  if (!dbPromise) {
    dbPromise = SQLite.openDatabaseAsync("meuruca-offline.db").then(async (db) => {
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS fleet_document_cache (
          document_id TEXT NOT NULL,
          organization_id TEXT NOT NULL,
          actor_id TEXT NOT NULL,
          document_json TEXT NOT NULL,
          cached_at TEXT NOT NULL,
          PRIMARY KEY (document_id, organization_id, actor_id)
        );
        CREATE INDEX IF NOT EXISTS fleet_document_cache_owner_idx
          ON fleet_document_cache(organization_id, actor_id, cached_at);
      `);
      return db;
    }).catch((error) => { dbPromise = null; throw error; });
  }
  return dbPromise;
}

/** Store only rows returned by the authenticated, organization-scoped Supabase query. */
export async function cacheFleetDocuments(
  organizationId: string, actorId: string, documents: FleetDocument[],
): Promise<void> {
  if (!organizationId.trim() || !actorId.trim()) throw new Error("Organização e utilizador são obrigatórios.");
  const db = await database();
  await db.withTransactionAsync(async () => {
    // This function receives a complete, RLS-filtered organization snapshot.
    // Replace it atomically so remotely deleted documents cannot survive offline.
    await db.runAsync(
      "DELETE FROM fleet_document_cache WHERE organization_id=? AND actor_id=?",
      organizationId, actorId,
    );
    const cachedAt = new Date().toISOString();
    for (const document of documents) {
      if (document.organization_id !== organizationId) continue;
      await db.runAsync(
        `INSERT INTO fleet_document_cache(document_id,organization_id,actor_id,document_json,cached_at)
         VALUES(?,?,?,?,?)`,
        document.id, organizationId, actorId, JSON.stringify(document), cachedAt,
      );
    }
  });
}

export async function listCachedFleetDocuments(
  organizationId: string, actorId: string, filter: { vehicleId?: string; driverId?: string } = {},
): Promise<FleetDocument[]> {
  if (!organizationId.trim() || !actorId.trim()) throw new Error("Organização e utilizador são obrigatórios.");
  const db = await database();
  const rows = await db.getAllAsync<{ document_json: string }>(
    "SELECT document_json FROM fleet_document_cache WHERE organization_id=? AND actor_id=? ORDER BY cached_at DESC",
    organizationId, actorId,
  );
  return rows.flatMap((row) => {
    try {
      const document = JSON.parse(row.document_json) as FleetDocument;
      if (document.organization_id !== organizationId) return [];
      if (filter.vehicleId && document.vehicle_id !== filter.vehicleId) return [];
      if (filter.driverId && document.driver_id !== filter.driverId) return [];
      return [document];
    } catch { return []; }
  });
}

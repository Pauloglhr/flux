/**
 * Sincronização: a planilha é a fonte da verdade.
 * 1) push: envia a fila local (upsert por id — repetir é seguro);
 * 2) pull: lê tudo da planilha e substitui o cache, preservando o que ainda está na fila.
 */
import { ENTITIES, type DataSet, type EntityName } from '../core/types';
import { SCHEMA_VERSION } from './schema';
import { getQueue, removeOps, replaceAll, updateOp, type LocalDB, type QueuedOp } from './db';

export interface Remote {
  /** Opcional: migra o esquema da planilha antes de sincronizar (com backup prévio). */
  ensureSchema?(): Promise<{ migrated: boolean; from: number; backupId?: string }>;
  upsert(entity: EntityName, records: Record<string, unknown>[]): Promise<{ written: string[]; conflicts: string[] }>;
  readAll(): Promise<{ data: DataSet; invalidRows: number; schemaVersion: number }>;
}

export interface SyncResult {
  data: DataSet;
  pushed: number;
  conflicts: number;
  invalidRows: number;
  stillPending: number;
  migratedFrom: number | null;
}

export async function syncOnce(db: LocalDB, remote: Remote): Promise<SyncResult> {
  const migration = remote.ensureSchema ? await remote.ensureSchema() : null;
  const queue = await getQueue(db);
  let pushed = 0, conflicts = 0;
  const byEntity = new Map<EntityName, QueuedOp[]>();
  for (const op of queue) byEntity.set(op.entity, [...(byEntity.get(op.entity) ?? []), op]);

  for (const [entity, ops] of byEntity) {
    try {
      const res = await remote.upsert(entity, ops.map((o) => o.record));
      const done = new Set([...res.written, ...res.conflicts]);
      await removeOps(db, ops.filter((o) => done.has(o.recordId)).map((o) => o.opId));
      pushed += res.written.length;
      conflicts += res.conflicts.length;
    } catch (e) {
      for (const op of ops) await updateOp(db, { ...op, attempts: op.attempts + 1, lastError: (e as Error).message });
      throw e;
    }
  }

  const { data, invalidRows, schemaVersion } = await remote.readAll();
  if (schemaVersion > SCHEMA_VERSION) {
    throw new Error('A planilha usa uma versão mais nova do Flux. Atualize o app neste aparelho.');
  }
  // O que ainda está na fila (não confirmado) prevalece sobre a cópia remota.
  const pending = await getQueue(db);
  for (const op of pending) {
    const list = data[op.entity] as unknown as Record<string, unknown>[];
    const i = list.findIndex((r) => r.id === op.recordId);
    if (i >= 0) list[i] = op.record; else list.push(op.record);
  }
  await replaceAll(db, data);
  return { data, pushed, conflicts, invalidRows, stillPending: pending.length, migratedFrom: migration?.migrated ? migration.from : null };
}

/** Remoto em memória, usado nos testes e no modo demonstração. */
export class MemoryRemote implements Remote {
  rows: DataSet = Object.fromEntries(ENTITIES.map((e) => [e, []])) as unknown as DataSet;
  failNext = 0;
  upsertCalls = 0;
  async upsert(entity: EntityName, records: Record<string, unknown>[]) {
    this.upsertCalls++;
    const list = this.rows[entity] as unknown as Record<string, unknown>[];
    const written: string[] = [], conflicts: string[] = [];
    for (const r of records) {
      const i = list.findIndex((x) => x.id === r.id);
      if (i >= 0 && Number(list[i].version) > Number(r.version)) { conflicts.push(String(r.id)); continue; }
      if (i >= 0) list[i] = { ...r }; else list.push({ ...r });
      written.push(String(r.id));
    }
    if (this.failNext > 0) { this.failNext--; throw new Error('resposta perdida'); } // grava mas a resposta "se perde"
    return { written, conflicts };
  }
  async readAll() {
    return { data: JSON.parse(JSON.stringify(this.rows)) as DataSet, invalidRows: 0, schemaVersion: SCHEMA_VERSION };
  }
}

/**
 * Cache local em IndexedDB: um banco por usuário (e um separado para o modo demonstração),
 * com uma store por entidade, a fila de operações pendentes e metadados.
 */
import { openDB, type IDBPDatabase } from 'idb';
import { ENTITIES, emptyData, type DataSet, type EntityName } from '../core/types';

export interface QueuedOp {
  opId: string; // = `${entity}:${id}:${version}`, idempotente
  entity: EntityName;
  recordId: string;
  record: Record<string, unknown>;
  queuedAt: string;
  attempts: number;
  lastError?: string;
}

export type LocalDB = IDBPDatabase;

export async function openLocal(name: string): Promise<LocalDB> {
  // v2: novas stores (rules, imports). O upgrade só cria o que falta, sem tocar nos dados existentes.
  return openDB(name, 2, {
    upgrade(db) {
      for (const e of ENTITIES) if (!db.objectStoreNames.contains(e)) db.createObjectStore(e, { keyPath: 'id' });
      if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'opId' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    },
  });
}

export async function loadAll(db: LocalDB): Promise<DataSet> {
  const d = emptyData();
  for (const e of ENTITIES) (d[e] as unknown[]) = await db.getAll(e);
  return d;
}

export async function putRecords(db: LocalDB, entity: EntityName, records: object[]): Promise<void> {
  const tx = db.transaction(entity, 'readwrite');
  await Promise.all([...records.map((r) => tx.store.put(r)), tx.done]);
}

export async function replaceAll(db: LocalDB, data: DataSet): Promise<void> {
  const tx = db.transaction(ENTITIES, 'readwrite');
  for (const e of ENTITIES) {
    const s = tx.objectStore(e);
    await s.clear();
    for (const r of data[e]) await s.put(r);
  }
  await tx.done;
}

export async function enqueue(db: LocalDB, entity: EntityName, records: { id: string; version: number }[]): Promise<void> {
  const tx = db.transaction('queue', 'readwrite');
  const now = new Date().toISOString();
  for (const r of records) {
    // Uma operação por registro: a versão mais nova substitui a pendente anterior.
    const existing = await tx.store.getAll();
    for (const op of existing as QueuedOp[]) if (op.entity === entity && op.recordId === r.id) await tx.store.delete(op.opId);
    await tx.store.put({ opId: `${entity}:${r.id}:${r.version}`, entity, recordId: r.id, record: r, queuedAt: now, attempts: 0 } satisfies QueuedOp);
  }
  await tx.done;
}

export const getQueue = (db: LocalDB) => db.getAll('queue') as Promise<QueuedOp[]>;
export const removeOps = async (db: LocalDB, ids: string[]) => {
  const tx = db.transaction('queue', 'readwrite');
  await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done]);
};
export const updateOp = (db: LocalDB, op: QueuedOp) => db.put('queue', op);

export const getMeta = <T>(db: LocalDB, key: string) => db.get('meta', key) as Promise<T | undefined>;
export const setMeta = (db: LocalDB, key: string, value: unknown) => db.put('meta', value, key);

/** Apaga o cache local inteiro (sair da conta). */
export async function wipe(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(name);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}

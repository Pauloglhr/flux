import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { emptyData, type DataSet, type EntityName } from '../core/types';
import { touch } from '../core/ops';
import { enqueue, getMeta, getQueue, loadAll, openLocal, putRecords, replaceAll, setMeta, wipe, type LocalDB } from './db';
import { SheetsClient, AuthError } from './sheets';
import { syncOnce } from './sync';
import * as auth from './auth';
import { defaultCategories, demoData } from './seed';

export type Mode = 'demo' | 'local' | 'google';
export type SyncState = 'sincronizado' | 'pendente' | 'sincronizando' | 'erro' | 'offline' | 'entrar' | 'local';

interface StoreValue {
  ready: boolean;
  mode: Mode;
  data: DataSet;
  user: string | null;
  spreadsheetId: string | null;
  sync: { state: SyncState; pending: number; lastSync: string | null; error: string | null };
  online: boolean;
  needsOnboarding: boolean;
  save: <E extends EntityName>(entity: E, records: DataSet[E]) => Promise<void>;
  remove: <E extends EntityName>(entity: E, ids: string[]) => Promise<void>;
  restore: <E extends EntityName>(entity: E, ids: string[]) => Promise<void>;
  syncNow: (interactive?: boolean) => Promise<void>;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  createSpreadsheet: () => Promise<void>;
  linkSpreadsheet: (idOrUrl: string) => Promise<void>;
  findSpreadsheets: () => Promise<{ id: string; name: string }[]>;
  backup: () => Promise<string>;
  canEditExisting: () => boolean;
  undoImport: (batchId: string) => Promise<number>;
  exportJSON: () => string;
  importJSON: (json: string) => Promise<void>;
}

const Ctx = createContext<StoreValue | null>(null);
export const useStore = () => { const v = useContext(Ctx); if (!v) throw new Error('StoreProvider ausente'); return v; };

const LS_USER = 'flux.user';
const isDemo = () => import.meta.env.VITE_FORCE_DEMO === '1' || new URLSearchParams(location.search).has('demo');

export function StoreProvider({ children }: { children: ReactNode }) {
  const mode: Mode = isDemo() ? 'demo' : auth.googleConfigured() ? 'google' : 'local';
  const [ready, setReady] = useState(false);
  const [data, setData] = useState<DataSet>(emptyData());
  const [user, setUser] = useState<string | null>(mode === 'google' ? localStorage.getItem(LS_USER) : null);
  const [spreadsheetId, setSpreadsheetId] = useState<string | null>(null);
  const [sync, setSync] = useState<StoreValue['sync']>({ state: mode === 'google' ? 'entrar' : 'local', pending: 0, lastSync: null, error: null });
  const [online, setOnline] = useState(navigator.onLine);
  const dbRef = useRef<LocalDB | null>(null);
  const dataRef = useRef<DataSet>(data);
  dataRef.current = data;
  const syncing = useRef(false);
  const client = useMemo(() => new SheetsClient(auth.getToken), []);

  const dbName = mode === 'demo' ? 'flux-demo' : mode === 'local' ? 'flux-local' : user ? `flux-${user}` : null;

  // abre o cache local do usuário
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!dbName) { setReady(true); return; }
      const db = await openLocal(dbName);
      if (cancelled) return;
      dbRef.current = db;
      let d = await loadAll(db);
      if (mode === 'demo' && !d.accounts.length) { d = demoData(); await replaceAll(db, d); }
      if (mode === 'local' && !d.categories.length) { d.categories = defaultCategories(); await putRecords(db, 'categories', d.categories); }
      const sid = (await getMeta<string>(db, 'spreadsheetId')) ?? null;
      const last = (await getMeta<string>(db, 'lastSync')) ?? null;
      client.spreadsheetId = sid;
      setSpreadsheetId(sid);
      setData(d);
      const q = await getQueue(db);
      setSync((s) => ({ ...s, pending: q.length, lastSync: last, state: mode !== 'google' ? 'local' : !auth.hasValidToken() ? 'entrar' : q.length ? 'pendente' : 'sincronizado' }));
      setReady(true);
    })();
    return () => { cancelled = true; };
  }, [dbName, mode, client]);

  const syncNow = useCallback(async (interactive = false) => {
    const db = dbRef.current;
    if (mode !== 'google' || !db || !client.spreadsheetId || syncing.current) return;
    if (!navigator.onLine) { setSync((s) => ({ ...s, state: 'offline' })); return; }
    if (!auth.hasValidToken() && !interactive) { setSync((s) => ({ ...s, state: 'entrar' })); return; }
    syncing.current = true;
    setSync((s) => ({ ...s, state: 'sincronizando', error: null }));
    try {
      if (interactive) await auth.getToken(false);
      const r = await syncOnce(db, client);
      const now = new Date().toISOString();
      await setMeta(db, 'lastSync', now);
      setData(r.data);
      const warn = r.migratedFrom !== null ? `Planilha atualizada para a versão ${r.migratedFrom + 1}+ do Flux. Uma cópia de segurança foi salva no seu Drive antes.` : r.invalidRows ? `${r.invalidRows} linha(s) inválida(s) na planilha foram ignoradas.` : r.conflicts ? `${r.conflicts} registro(s) tinham versão mais nova na planilha e foram mantidos de lá.` : null;
      setSync({ state: r.stillPending ? 'pendente' : 'sincronizado', pending: r.stillPending, lastSync: now, error: warn });
    } catch (e) {
      const q = await getQueue(db);
      setSync((s) => ({ ...s, state: e instanceof AuthError ? 'entrar' : 'erro', pending: q.length, error: (e as Error).message }));
    } finally {
      syncing.current = false;
    }
  }, [client, mode]);

  // sincroniza ao voltar a conexão, ao reabrir a aba e a cada 2 minutos
  useEffect(() => {
    const on = () => { setOnline(true); void syncNow(); };
    const off = () => { setOnline(false); setSync((s) => ({ ...s, state: 'offline' })); };
    const vis = () => { if (document.visibilityState === 'visible') void syncNow(); };
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    document.addEventListener('visibilitychange', vis);
    const timer = setInterval(() => void syncNow(), 120_000);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); document.removeEventListener('visibilitychange', vis); clearInterval(timer); };
  }, [syncNow]);

  const canEditExisting = useCallback(() => mode !== 'google' || navigator.onLine, [mode]);

  const persist = useCallback(async <E extends EntityName>(entity: E, records: DataSet[E]) => {
    const db = dbRef.current;
    if (!db) throw new Error('Armazenamento local indisponível.');
    await putRecords(db, entity, records);
    if (mode === 'google') await enqueue(db, entity, records as { id: string; version: number }[]);
    const apply = (d: DataSet) => {
      const map = new Map((d[entity] as { id: string }[]).map((r) => [r.id, r]));
      for (const r of records as { id: string }[]) map.set(r.id, r);
      return { ...d, [entity]: [...map.values()] };
    };
    dataRef.current = apply(dataRef.current);
    setData(apply);
    if (mode === 'google') {
      const q = await getQueue(db);
      setSync((s) => ({ ...s, pending: q.length, state: navigator.onLine ? s.state === 'entrar' ? 'entrar' : 'pendente' : 'offline' }));
      void syncNow();
    }
  }, [mode, syncNow]);

  const save = useCallback(async <E extends EntityName>(entity: E, records: DataSet[E]) => {
    const existing = new Map((dataRef.current[entity] as { id: string; version: number }[]).map((r) => [r.id, r]));
    const editsExisting = (records as { id: string }[]).some((r) => existing.has(r.id));
    if (editsExisting && !canEditExisting()) throw new Error('Sem conexão: offline só é possível criar lançamentos novos. Edite quando a conexão voltar.');
    const stamped = (records as { id: string; version: number }[]).map((r) => {
      const prev = existing.get(r.id);
      return prev ? touch(prev as never, r as never) : r;
    }) as DataSet[E];
    await persist(entity, stamped);
  }, [canEditExisting, persist]);

  const setDeleted = useCallback(async <E extends EntityName>(entity: E, ids: string[], deleted: boolean) => {
    if (!canEditExisting()) throw new Error('Sem conexão: exclusões ficam disponíveis quando a conexão voltar.');
    const now = new Date().toISOString();
    const recs = (dataRef.current[entity] as { id: string; version: number; deletedAt: string | null }[])
      .filter((r) => ids.includes(r.id))
      .map((r) => touch(r as never, { deletedAt: deleted ? now : null } as never)) as DataSet[E];
    await persist(entity, recs);
  }, [canEditExisting, persist]);

  const remove = useCallback(<E extends EntityName>(e: E, ids: string[]) => setDeleted(e, ids, true), [setDeleted]);

  /** Desfaz um lote de importação: exclui (logicamente) só o que ele criou. */
  const undoImport = useCallback(async (batchId: string) => {
    const ids = dataRef.current.transactions.filter((t) => t.importBatch === batchId && !t.deletedAt).map((t) => t.id);
    if (ids.length) await setDeleted('transactions', ids, true);
    await setDeleted('imports', [batchId], true);
    return ids.length;
  }, [setDeleted]);
  const restore = useCallback(<E extends EntityName>(e: E, ids: string[]) => setDeleted(e, ids, false), [setDeleted]);

  const signIn = useCallback(async () => {
    const email = await auth.signIn();
    localStorage.setItem(LS_USER, email);
    setUser(email);
    setSync((s) => ({ ...s, state: 'pendente', error: null }));
  }, []);

  const signOut = useCallback(async () => {
    const db = dbRef.current;
    if (db) {
      const q = await getQueue(db);
      if (q.length && !confirm(`Há ${q.length} alteração(ões) ainda não sincronizada(s). Sair agora vai apagá-las deste aparelho. Continuar?`)) return;
      db.close();
    }
    if (dbName) await wipe(dbName);
    await auth.signOut();
    localStorage.removeItem(LS_USER);
    location.reload();
  }, [dbName]);

  const afterLink = useCallback(async (id: string) => {
    const db = dbRef.current!;
    client.spreadsheetId = id;
    await setMeta(db, 'spreadsheetId', id);
    setSpreadsheetId(id);
    await syncNow(true);
  }, [client, syncNow]);

  const createSpreadsheet = useCallback(async () => {
    const { id } = await client.createSpreadsheet();
    const db = dbRef.current!;
    // categorias iniciais vão para a fila e sobem na primeira sincronização
    const cats = defaultCategories();
    await putRecords(db, 'categories', cats);
    await enqueue(db, 'categories', cats);
    await afterLink(id);
  }, [client, afterLink]);

  const linkSpreadsheet = useCallback(async (idOrUrl: string) => {
    const id = idOrUrl.match(/\/d\/([a-zA-Z0-9-_]+)/)?.[1] ?? idOrUrl.trim();
    if (!/^[a-zA-Z0-9-_]{20,}$/.test(id)) throw new Error('ID ou link de planilha inválido.');
    client.spreadsheetId = id;
    await client.readAll(); // valida acesso e estrutura antes de vincular
    await afterLink(id);
  }, [client, afterLink]);

  const findSpreadsheets = useCallback(async () => {
    const token = await auth.getToken(false);
    const q = encodeURIComponent("mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and name contains 'Flux'");
    const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return [];
    return ((await res.json()) as { files: { id: string; name: string }[] }).files.filter((f) => !f.name.includes('backup'));
  }, []);

  const backup = useCallback(() => client.backup(), [client]);

  const exportJSON = useCallback(() => JSON.stringify({ app: 'flux', exportedAt: new Date().toISOString(), data }, null, 1), [data]);

  /** Restaura um backup JSON por cima (registros com o mesmo id são substituídos; nada é apagado). */
  const importJSON = useCallback(async (json: string) => {
    const parsed = JSON.parse(json) as { app?: string; data?: DataSet };
    if (parsed.app !== 'flux' || !parsed.data) throw new Error('Arquivo não é um backup do Flux.');
    for (const e of Object.keys(parsed.data) as EntityName[]) {
      const recs = parsed.data[e] ?? [];
      if (recs.length) await persist(e, recs as never);
    }
  }, [persist]);

  const value: StoreValue = {
    ready, mode, data, user, spreadsheetId, sync, online,
    needsOnboarding: mode === 'google' && (!user || !spreadsheetId),
    save, remove, restore, syncNow, signIn, signOut, createSpreadsheet, linkSpreadsheet, findSpreadsheets, backup,
    canEditExisting, exportJSON, importJSON, undoImport,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

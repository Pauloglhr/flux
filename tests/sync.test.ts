import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { enqueue, getQueue, loadAll, openLocal, putRecords } from '../src/data/db';
import { MemoryRemote, syncOnce } from '../src/data/sync';
import { simpleTx, touch } from '../src/core/ops';
import { fromRow, toRow, SCHEMA } from '../src/data/schema';

let n = 0;
const dbName = () => `test-${n++}`;
const expense = () => simpleTx({ kind: 'despesa', env: 'pessoal', date: '2026-12-15', amount: 2590, description: 'iFood', categoryId: null, accountId: 'a' });

describe('sincronização', () => {
  it('critério 6: despesa criada offline aparece uma única vez após reconectar', async () => {
    const remote = new MemoryRemote();
    const db = await openLocal(dbName());
    const t = expense();
    await putRecords(db, 'transactions', [t]);
    await enqueue(db, 'transactions', [t]);
    // "fecha e reabre": nova conexão com o mesmo banco
    db.close();
    const db2 = await openLocal(`test-${n - 1}`);
    expect((await loadAll(db2)).transactions).toHaveLength(1);
    expect(await getQueue(db2)).toHaveLength(1);
    await syncOnce(db2, remote);
    await syncOnce(db2, remote);
    expect(remote.rows.transactions).toHaveLength(1);
    expect(await getQueue(db2)).toHaveLength(0);
    // "outro aparelho" lê da planilha
    const other = await openLocal(dbName());
    const res = await syncOnce(other, remote);
    expect(res.data.transactions.filter((x) => x.id === t.id)).toHaveLength(1);
  });

  it('critério 5: repetir a operação após perder a resposta não duplica', async () => {
    const remote = new MemoryRemote();
    remote.failNext = 1;
    const db = await openLocal(dbName());
    const t = expense();
    await enqueue(db, 'transactions', [t]);
    await expect(syncOnce(db, remote)).rejects.toThrow();
    expect(await getQueue(db)).toHaveLength(1); // continua pendente
    await syncOnce(db, remote);
    expect(remote.rows.transactions).toHaveLength(1);
  });

  it('duas compras reais iguais (ids diferentes) são preservadas', async () => {
    const remote = new MemoryRemote();
    const db = await openLocal(dbName());
    await enqueue(db, 'transactions', [expense(), expense()]);
    await syncOnce(db, remote);
    expect(remote.rows.transactions).toHaveLength(2);
  });

  it('edição mais nova na planilha não é sobrescrita por versão antiga', async () => {
    const remote = new MemoryRemote();
    const db = await openLocal(dbName());
    const t = expense();
    remote.rows.transactions.push(touch(t, { description: 'editado em outro aparelho' }));
    await enqueue(db, 'transactions', [t]);
    const r = await syncOnce(db, remote);
    expect(r.conflicts).toBe(1);
    expect(r.data.transactions[0].description).toBe('editado em outro aparelho');
  });

  it('nova versão do mesmo registro substitui a pendente na fila', async () => {
    const db = await openLocal(dbName());
    const t = expense();
    await enqueue(db, 'transactions', [t]);
    await enqueue(db, 'transactions', [touch(t, { amount: 3000 })]);
    const q = await getQueue(db);
    expect(q).toHaveLength(1);
    expect(q[0].record.amount).toBe(3000);
  });
});

describe('esquema da planilha', () => {
  it('ida e volta preserva tipos, nulos e texto que parece fórmula', () => {
    const t = { ...expense(), description: '=IMPORTXML("x")', essential: null, dueDate: null };
    const header = SCHEMA.transactions.fields.map((f) => f[0]);
    const back = fromRow('transactions', header, toRow('transactions', t));
    expect(back).toEqual(t);
  });
  it('linha sem id é descartada', () => {
    expect(fromRow('accounts', ['id', 'name'], ['', 'x'])).toBeNull();
  });
});

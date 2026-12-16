import { useRef, useState } from 'react';
import { Archive, ArchiveRestore, Plus } from 'lucide-react';
import { useStore } from '../data/store';
import { usePrefs } from '../ui/prefs';
import { Field, Panel, Segmented, Sheet, useAction } from '../ui/kit';
import { clearPin, hasPin, setPin } from '../data/pin';
import { base } from '../core/ops';
import { alive, type Category, type Env } from '../core/types';
import { formatBR } from '../core/dates';

export function Settings() {
  const store = useStore();
  const prefs = usePrefs();
  const run = useAction();
  const [pinOpen, setPinOpen] = useState(false);
  const [pinOn, setPinOn] = useState(hasPin());
  const fileRef = useRef<HTMLInputElement>(null);

  const downloadBackup = () => {
    const blob = new Blob([store.exportJSON()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `flux-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="settings">
      <Panel title="Aparência">
        <div className="set-row"><span>Tema</span>
          <Segmented size="sm" label="Tema" value={prefs.theme} onChange={(v) => prefs.set('theme', v)} options={[{ value: 'claro', label: 'Claro' }, { value: 'escuro', label: 'Escuro' }]} />
        </div>
        <div className="set-row col"><span>Como contar compras no cartão</span>
          <Segmented size="sm" label="Regime" value={prefs.regime} onChange={(v) => prefs.set('regime', v)} options={[{ value: 'fatura', label: 'Por fatura' }, { value: 'competencia', label: 'Competência' }, { value: 'caixa', label: 'Caixa' }]} />
          <small className="muted">{prefs.regime === 'fatura' ? 'Cada parcela conta no mês em que a fatura vence (padrão).' : prefs.regime === 'competencia' ? 'A compra inteira conta na data em que foi feita.' : 'Só conta quando a fatura é paga, dividida pelas categorias da fatura.'}</small>
        </div>
      </Panel>

      <Panel title="Privacidade e bloqueio">
        <div className="set-row"><span>Ocultar valores</span>
          <label className="switch"><input type="checkbox" checked={prefs.privacy} onChange={(e) => prefs.set('privacy', e.target.checked)} /><i aria-hidden /></label>
        </div>
        <div className="set-row"><span>PIN de desbloqueio</span>
          {pinOn ? <button className="btn small ghost" onClick={() => { clearPin(); setPinOn(false); }}>Remover PIN</button> : <button className="btn small" onClick={() => setPinOpen(true)}>Definir PIN</button>}
        </div>
        {pinOn && (
          <div className="set-row"><span>Bloquear após inatividade</span>
            <select className="mini" value={prefs.lockMinutes} onChange={(e) => prefs.set('lockMinutes', Number(e.target.value))} aria-label="Minutos até bloquear">
              <option value={1}>1 min</option><option value={5}>5 min</option><option value={15}>15 min</option><option value={0}>Nunca</option>
            </select>
          </div>
        )}
        <small className="muted">O PIN impede que alguém com seu aparelho desbloqueado abra o Flux. Ele é curto e não protege contra quem copiar os arquivos do navegador; a proteção principal é sua conta Google e o bloqueio de tela do aparelho.</small>
      </Panel>

      <Panel title="Dados e sincronização">
        {store.mode === 'google' && (
          <>
            <div className="set-row"><span>Conta</span><span className="muted">{store.user}</span></div>
            <div className="set-row"><span>Planilha</span>{store.spreadsheetId ? <a className="link" href={`https://docs.google.com/spreadsheets/d/${store.spreadsheetId}/edit`} target="_blank" rel="noopener">Abrir no Google Sheets</a> : <span className="muted">não vinculada</span>}</div>
            <div className="set-row"><span>Situação</span><span className="muted">{store.sync.state}{store.sync.pending ? ` · ${store.sync.pending} pendente(s)` : ''}{store.sync.lastSync ? ` · ${formatBR(store.sync.lastSync.slice(0, 10))} ${store.sync.lastSync.slice(11, 16)} UTC` : ''}</span></div>
            {store.sync.error && <p className="hint warn-box">{store.sync.error}</p>}
            <div className="btn-row">
              <button className="btn small" onClick={() => run(() => store.syncNow(true))}>Sincronizar agora</button>
              <button className="btn small ghost" onClick={() => run(async () => { await store.backup(); }, 'Cópia de segurança criada no seu Drive')}>Backup no Drive</button>
              <button className="btn small ghost" onClick={() => run(() => store.signOut())}>Sair</button>
            </div>
            <small className="muted">Edite os dados pelo app. Alterações feitas direto na planilha são lidas na próxima sincronização; linhas com formato inválido são ignoradas e avisadas.</small>
          </>
        )}
        {store.mode === 'local' && <p className="hint warn-box">Modo somente neste aparelho: o login Google não está configurado (veja o README). Os dados ficam só neste navegador. Faça backups.</p>}
        {store.mode === 'demo' && <p className="hint warn-box">Modo demonstração com dados fictícios, num armazenamento separado. Nada aqui vai para a planilha.</p>}
        <div className="btn-row">
          <button className="btn small ghost" onClick={downloadBackup}>Baixar backup (JSON)</button>
          <button className="btn small ghost" onClick={() => fileRef.current?.click()}>Restaurar backup</button>
          <input ref={fileRef} type="file" accept="application/json" hidden onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            if (!confirm('Restaurar este backup? Registros com o mesmo ID serão substituídos; nada será apagado.')) return;
            await run(async () => store.importJSON(await file.text()), 'Backup restaurado');
            e.target.value = '';
          }} />
        </div>
      </Panel>

      <Imports />
      <Categories />
      <PinSetup open={pinOpen} onClose={() => setPinOpen(false)} onDone={() => setPinOn(true)} />
    </div>
  );
}

function Imports() {
  const { data, undoImport } = useStore();
  const run = useAction();
  const batches = alive(data.imports).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 15);
  const target = (id: string) => data.cards.find((c) => c.id === id)?.name ?? data.accounts.find((a) => a.id === id)?.name ?? '—';
  return (
    <Panel title="Importações">
      {batches.length === 0 ? <p className="muted small">Nenhuma importação ainda. Importe faturas em Transações ou na tela do cartão.</p> : (
        <ul className="imp-hist">
          {batches.map((b) => (
            <li key={b.id}>
              <span><strong>{b.source}</strong><span className="muted small">{b.fileName} · {target(b.targetId)} · {b.created} lançamento(s) · {new Date(b.createdAt).toLocaleDateString('pt-BR')}</span></span>
              <button className="btn small ghost" onClick={() => { if (confirm(`Desfazer a importação de "${b.fileName}"? Os ${b.created} lançamentos criados por ela vão para a lixeira.`)) void run(async () => { const n = await undoImport(b.id); return n; }, 'Importação desfeita'); }}>Desfazer</button>
            </li>
          ))}
        </ul>
      )}
      <small className="muted">Desfazer remove só o que a importação criou. Lançamentos manuais e ajustes de valor em parcelas existentes ficam como estão.</small>
    </Panel>
  );
}

function Categories() {
  const { data, save } = useStore();
  const run = useAction();
  const [env, setEnv] = useState<Env>('pessoal');
  const [kind, setKind] = useState<'despesa' | 'receita'>('despesa');
  const [showArchived, setShowArchived] = useState(false);
  const [newName, setNewName] = useState('');
  const [parent, setParent] = useState('');
  const cats = alive(data.categories).filter((c) => c.env === env && c.kind === kind).sort((a, b) => a.order - b.order);
  const parents = cats.filter((c) => !c.parentId);
  const add = () => run(async () => {
    if (!newName.trim()) throw new Error('Digite o nome da categoria.');
    const p = cats.find((c) => c.id === parent);
    const rec: Category = { ...base(), name: newName.trim(), env, kind, parentId: parent || null, essential: p?.essential ?? false, color: p?.color ?? '#888888', archived: false, order: Math.max(0, ...data.categories.map((c) => c.order)) + 1 };
    await save('categories', [rec]);
    setNewName('');
  }, 'Categoria criada');
  const update = (c: Category, patch: Partial<Category>) => run(() => save('categories', [{ ...c, ...patch }]));
  return (
    <Panel title="Categorias">
      <div className="btn-row">
        <Segmented size="sm" label="Ambiente" value={env} onChange={setEnv} options={[{ value: 'pessoal', label: 'Pessoal' }, { value: 'profissional', label: 'Profissional' }]} />
        <Segmented size="sm" label="Tipo" value={kind} onChange={setKind} options={[{ value: 'despesa', label: 'Despesas' }, { value: 'receita', label: 'Receitas' }]} />
      </div>
      <ul className="cat-admin">
        {parents.filter((p) => showArchived || !p.archived).map((p) => (
          <li key={p.id}>
            <CatRow c={p} onUpdate={update} />
            <ul>{cats.filter((c) => c.parentId === p.id && (showArchived || !c.archived)).map((c) => <li key={c.id}><CatRow c={c} onUpdate={update} /></li>)}</ul>
          </li>
        ))}
      </ul>
      <div className="add-cat">
        <input aria-label="Nova categoria" placeholder="Nova categoria" value={newName} onChange={(e) => setNewName(e.target.value)} />
        <select aria-label="Dentro de" value={parent} onChange={(e) => setParent(e.target.value)}><option value="">Principal</option>{parents.filter((p) => !p.archived).map((p) => <option key={p.id} value={p.id}>em {p.name}</option>)}</select>
        <button className="btn small" onClick={add}><Plus size={16} aria-hidden /> Adicionar</button>
      </div>
      <label className="check small"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Mostrar arquivadas</label>
      <small className="muted">Arquivar esconde a categoria dos formulários sem alterar lançamentos antigos.</small>
    </Panel>
  );
}

function CatRow({ c, onUpdate }: { c: Category; onUpdate: (c: Category, p: Partial<Category>) => void }) {
  const [name, setName] = useState(c.name);
  return (
    <div className={`cat-row-admin ${c.archived ? 'archived' : ''}`}>
      <input type="color" aria-label={`Cor de ${c.name}`} value={c.color} onChange={(e) => onUpdate(c, { color: e.target.value })} />
      <input aria-label="Nome" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== c.name && onUpdate(c, { name: name.trim() })} />
      {c.kind === 'despesa' && <label className="check small" title="Essencial"><input type="checkbox" checked={c.essential} onChange={(e) => onUpdate(c, { essential: e.target.checked })} /> essencial</label>}
      <button className="icon-btn" aria-label={c.archived ? 'Restaurar' : 'Arquivar'} onClick={() => onUpdate(c, { archived: !c.archived })}>{c.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}</button>
    </div>
  );
}

export function PinSetup({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const run = useAction();
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const submit = () => run(async () => {
    if (a !== b) throw new Error('Os PINs não conferem.');
    await setPin(a);
    setA(''); setB('');
    onDone(); onClose();
  }, 'PIN definido');
  return (
    <Sheet open={open} onClose={onClose} title="Definir PIN" footer={<><button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={submit}>Salvar</button></>}>
      <Field label="PIN (4 ou 6 dígitos)">{(id) => <input id={id} type="password" inputMode="numeric" maxLength={6} value={a} onChange={(e) => setA(e.target.value.replace(/\D/g, ''))} />}</Field>
      <Field label="Repita o PIN">{(id) => <input id={id} type="password" inputMode="numeric" maxLength={6} value={b} onChange={(e) => setB(e.target.value.replace(/\D/g, ''))} />}</Field>
    </Sheet>
  );
}

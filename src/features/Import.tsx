import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileUp, Lock } from 'lucide-react';
import { useStore } from '../data/store';
import { Money, Sheet, useToast } from '../ui/kit';
import { addMonthsYM, formatBR, monthLabel, type YearMonth } from '../core/dates';
import { invoiceSummary } from '../core/cards';
import { alive } from '../core/types';
import { formatBRL } from '../core/money';
import { parsePdfLines, parseTextFile } from '../import/parsers';
import { buildProposal, buildRecords, resolveInvoiceMonth, statementSum, type Proposal, type ProposalStatus, type Target } from '../import/reconcile';
import { ImportError, type ParsedStatement } from '../import/types';
import { categoryOptions } from './TxForm';

const STATUS_LABEL: Record<ProposalStatus, { text: string; tone: string }> = {
  nova: { text: 'nova', tone: 'ok' },
  'ja-importada': { text: 'já importada', tone: '' },
  duplicada: { text: 'já lançada', tone: 'warn' },
  'parcela-existente': { text: 'parcela existente', tone: '' },
  pagamento: { text: 'pagamento', tone: '' },
  fatura: { text: 'pag. de fatura?', tone: 'warn' },
};

type Override = Partial<Pick<Proposal, 'include' | 'categoryId' | 'invoiceMonth'>>;

export function ImportSheet({ open, onClose, presetCardId }: { open: boolean; onClose: () => void; presetCardId?: string }) {
  const { data, save, undoImport } = useStore();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; buf: ArrayBuffer; isPdf: boolean } | null>(null);
  const [password, setPassword] = useState('');
  const [needPassword, setNeedPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [st, setSt] = useState<ParsedStatement | null>(null);
  const [targetKey, setTargetKey] = useState('');
  const [month, setMonth] = useState<YearMonth | ''>('');
  const [overrides, setOverrides] = useState<Record<number, Override>>({});

  useEffect(() => {
    if (!open) return;
    setFile(null); setPassword(''); setNeedPassword(false); setError(''); setSt(null); setTargetKey(''); setMonth(''); setOverrides({});
  }, [open]);

  const cards = alive(data.cards).filter((c) => !c.archived);
  const accounts = alive(data.accounts).filter((a) => !a.archived);

  async function read(f: { name: string; buf: ArrayBuffer; isPdf: boolean }, pwd?: string) {
    setBusy(true); setError('');
    try {
      let parsed: ParsedStatement;
      if (f.isPdf) {
        const { pdfToLines } = await import('../import/pdf');
        parsed = parsePdfLines(await pdfToLines(f.buf.slice(0), pwd || undefined));
      } else {
        parsed = parseTextFile(f.name, decodeText(f.buf));
      }
      setNeedPassword(false);
      setPassword(''); // a senha não é guardada depois de abrir o arquivo
      setSt(parsed);
      setOverrides({});
      // destino automático: pelo final do cartão, depois pela instituição
      if (parsed.type === 'extrato') {
        const acc = accounts.find((a) => a.institution === parsed.institution) ?? accounts[0];
        setTargetKey(acc ? `acc:${acc.id}` : '');
      } else {
        const card = cards.find((c) => c.id === presetCardId)
          ?? cards.find((c) => parsed.last4 && c.last4 === parsed.last4)
          ?? cards.find((c) => c.institution === parsed.institution)
          ?? cards[0];
        setTargetKey(card ? `card:${card.id}` : '');
        setMonth(card ? resolveInvoiceMonth(parsed, card) : parsed.invoiceMonth ?? '');
      }
    } catch (e) {
      const err = e as ImportError;
      if (err.code === 'senha' || err.code === 'senha-incorreta') { setNeedPassword(true); setError(err.code === 'senha-incorreta' ? 'Senha incorreta.' : ''); }
      else setError(err.message || 'Não foi possível ler o arquivo.');
    } finally { setBusy(false); }
  }

  async function pick(f: File) {
    const isPdf = /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
    if (f.size > 15 * 1024 * 1024) { setError('Arquivo grande demais (máx. 15 MB).'); return; }
    const next = { name: f.name, buf: await f.arrayBuffer(), isPdf };
    setFile(next);
    await read(next);
  }

  const target: Target | null = useMemo(() => {
    if (targetKey.startsWith('card:')) { const c = cards.find((x) => `card:${x.id}` === targetKey); return c ? { type: 'card', card: c } : null; }
    if (targetKey.startsWith('acc:')) { const a = accounts.find((x) => `acc:${x.id}` === targetKey); return a ? { type: 'account', account: a } : null; }
    return null;
  }, [targetKey, cards, accounts]);

  const base = useMemo(() => (st && target ? buildProposal(st, target, target.type === 'card' ? (month || null) : null, data) : []), [st, target, month, data]);
  const proposals = useMemo(() => base.map((p) => ({ ...p, ...overrides[p.idx] })), [base, overrides]);
  const setO = (idx: number, o: Override) => setOverrides((m) => ({ ...m, [idx]: { ...m[idx], ...o } }));

  const env = target?.type === 'card' ? target.card.env : target?.type === 'account' ? target.account.env : 'pessoal';
  const catsDesp = useMemo(() => categoryOptions(data.categories, env, 'despesa'), [data.categories, env]);
  const catsRec = useMemo(() => categoryOptions(data.categories, env, 'receita'), [data.categories, env]);

  const result = useMemo(() => (st && target ? buildRecords(proposals, target, st, file?.name ?? '', data, target.type === 'card' ? (month || null) : null) : null), [proposals, target, st, file, data, month]);

  // como a fatura fica no Flux depois de importar (prévia)
  const preview = useMemo(() => {
    if (!result || !target || target.type !== 'card' || !month) return null;
    const map = new Map(data.transactions.map((t) => [t.id, t]));
    for (const t of [...result.create, ...result.update]) map.set(t.id, t);
    return invoiceSummary(target.card, month, [...map.values()]).total;
  }, [result, target, month, data.transactions]);

  const counts = useMemo(() => {
    const c: Partial<Record<ProposalStatus, number>> = {};
    proposals.forEach((p) => { c[p.status] = (c[p.status] ?? 0) + 1; });
    return c;
  }, [proposals]);
  const selected = proposals.filter((p) => p.include);
  const sum = st ? statementSum(st) : 0;
  const totalOk = st?.declaredTotal == null ? null : st.declaredTotal === sum;
  const missingCat = selected.filter((p) => p.line.kind !== 'pagamento' && !p.categoryId).length;

  async function confirm() {
    if (!result || !st) return;
    if (!result.create.length && !result.update.length) { toast({ text: 'Nada novo para importar.' }); return; }
    setBusy(true);
    try {
      await save('transactions', [...result.create, ...result.update]);
      if (result.rules.length) await save('rules', result.rules);
      await save('imports', [result.batch]);
      const batch = result.batch;
      toast({
        text: `${result.create.length} lançamento(s) importado(s)${result.update.length ? `, ${result.update.length} ajustado(s)` : ''}`,
        action: { label: 'Desfazer', run: () => void undoImport(batch.id) },
      });
      onClose();
    } catch (e) { toast({ text: (e as Error).message, tone: 'erro' }); }
    finally { setBusy(false); }
  }

  const title = st ? 'Revisar importação' : 'Importar fatura ou extrato';
  return (
    <Sheet open={open} onClose={onClose} title={title} wide
      footer={st ? <>
        <button className="btn ghost" onClick={() => { setSt(null); setFile(null); }}>Outro arquivo</button>
        <button className="btn primary" onClick={confirm} disabled={busy || !target || (!result?.create.length && !result?.update.length)}>
          {busy ? 'Importando…' : `Importar ${result?.create.length ?? 0}${result?.update.length ? ` + ajustar ${result.update.length}` : ''}`}
        </button>
      </> : undefined}>
      {!st ? (
        <div className="imp-start">
          <button className="drop" onClick={() => fileRef.current?.click()} disabled={busy}
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void pick(f); }}>
            <FileUp size={28} aria-hidden />
            <strong>{busy ? 'Lendo…' : file ? file.name : 'Escolher arquivo'}</strong>
            <span className="muted small">PDF da fatura (Nubank, Banco do Brasil) · CSV do Nubank · OFX de qualquer banco</span>
          </button>
          <input ref={fileRef} type="file" hidden accept=".pdf,.csv,.ofx,application/pdf,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ''; }} />
          {needPassword && file && (
            <div className="pwd">
              <label className="small" htmlFor="pdfpwd"><Lock size={14} aria-hidden /> Este PDF tem senha (no BB e no Itaú costuma ser parte do CPF)</label>
              <div className="link-row">
                <input id="pdfpwd" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void read(file, password); }} />
                <button className="btn" onClick={() => read(file, password)} disabled={busy || !password}>Abrir</button>
              </div>
            </div>
          )}
          {error && <p className="hint warn-box" role="alert">{error}</p>}
          <p className="muted small">O arquivo é lido aqui no aparelho e não é enviado para lugar nenhum. A senha, se houver, fica só na memória durante a leitura. Nada é gravado antes da sua revisão.</p>
        </div>
      ) : (
        <div className="imp-review">
          <div className="imp-head">
            <div>
              <strong>{st.sourceLabel}</strong>
              <span className="muted small">
                {st.last4 && <> · final {st.last4}</>}
                {st.dueDate && <> · vence {formatBR(st.dueDate)}</>}
                {st.closingDate && <> · fechou {formatBR(st.closingDate)}</>}
              </span>
            </div>
            <div className="row2">
              <select aria-label="Importar para" value={targetKey} onChange={(e) => {
                setTargetKey(e.target.value);
                const c = cards.find((x) => `card:${x.id}` === e.target.value);
                if (c) setMonth(resolveInvoiceMonth(st, c));
              }}>
                <option value="">Escolha o destino…</option>
                {st.type !== 'extrato' && cards.map((c) => <option key={c.id} value={`card:${c.id}`}>{c.name}{c.last4 ? ` •••• ${c.last4}` : ''} (cartão)</option>)}
                {accounts.map((a) => <option key={a.id} value={`acc:${a.id}`}>{a.name} (conta)</option>)}
              </select>
              {target?.type === 'card' && month && (
                <select aria-label="Fatura" value={month} onChange={(e) => setMonth(e.target.value)}>
                  {[-2, -1, 0, 1, 2].map((n) => { const m = addMonthsYM(month, n); return <option key={m} value={m}>Fatura de {monthLabel(m)}</option>; })}
                </select>
              )}
            </div>
            {!cards.length && st.type !== 'extrato' && <p className="hint warn-box">Cadastre o cartão em Contas e cartões antes de importar a fatura.</p>}
          </div>

          <div className="imp-summary small">
            <span>{proposals.length} linhas lidas</span>
            {(['nova', 'duplicada', 'parcela-existente', 'ja-importada', 'pagamento', 'fatura'] as ProposalStatus[]).filter((s) => counts[s]).map((s) => (
              <span key={s} className={`chip-s ${STATUS_LABEL[s].tone}`}>{counts[s]} {STATUS_LABEL[s].text}</span>
            ))}
          </div>

          <div className={`imp-check small ${totalOk === false ? 'bad' : ''}`}>
            {totalOk === null ? <span className="muted">O arquivo não informa total para conferir.</span>
              : totalOk ? <><CheckCircle2 size={16} aria-hidden /> Soma lida <b>{formatBRL(sum)}</b> = total de compras da fatura</>
              : <><AlertTriangle size={16} aria-hidden /> Soma lida {formatBRL(sum)} ≠ fatura {formatBRL(st.declaredTotal!)} (diferença {formatBRL(st.declaredTotal! - sum)}). Confira antes de importar.</>}
            {preview !== null && month && <span className="muted"> · No Flux, a fatura de {monthLabel(month)} ficará com <Money value={preview} /></span>}
          </div>
          {st.warnings.filter((w) => !/não bate/.test(w)).map((w) => <p key={w} className="hint warn-box">{w}</p>)}
          {missingCat > 0 && <p className="hint">{missingCat} lançamento(s) sem categoria. Você pode importar assim e categorizar depois.</p>}

          <ul className="imp-list">
            {proposals.map((p) => {
              const l = p.line;
              const lbl = STATUS_LABEL[p.status];
              const isPay = l.kind === 'pagamento';
              const cats = l.kind === 'receita' ? catsRec : catsDesp;
              const locked = p.status === 'ja-importada';
              return (
                <li key={p.idx} className={p.include ? '' : 'off'}>
                  <label className="imp-row">
                    <input type="checkbox" checked={p.include} disabled={locked} onChange={(e) => setO(p.idx, { include: e.target.checked })} aria-label={`Importar ${l.description}`} />
                    <span className="imp-main">
                      <span className="imp-desc">{l.description}</span>
                      <span className="imp-meta">
                        {l.dateIsPurchase ? formatBR(l.date) : 'parcela'}
                        <span className={`chip-s ${lbl.tone}`}>{lbl.text}</span>
                        {p.categorySource === 'regra' && <span className="chip-s">regra</span>}
                      </span>
                      {p.note && <span className="imp-note">{p.note}</span>}
                    </span>
                    <span className={`imp-amt ${l.kind === 'credito' || l.kind === 'receita' ? 'pos' : ''}`}>
                      {l.kind === 'credito' || l.kind === 'receita' ? '+ ' : isPay ? '' : '− '}<Money value={l.amount} />
                    </span>
                  </label>
                  {p.include && !isPay && p.status !== 'parcela-existente' && (
                    <select className="imp-cat" aria-label={`Categoria de ${l.description}`} value={p.categoryId ?? ''} onChange={(e) => setO(p.idx, { categoryId: e.target.value || null })}>
                      <option value="">Sem categoria</option>
                      {cats.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                    </select>
                  )}
                  {p.include && isPay && month && (
                    <select className="imp-cat" aria-label="Fatura paga" value={p.invoiceMonth ?? month} onChange={(e) => setO(p.idx, { invoiceMonth: e.target.value })}>
                      {[-2, -1, 0].map((n) => { const m = addMonthsYM(month, n); return <option key={m} value={m}>Paga a fatura de {monthLabel(m)}</option>; })}
                    </select>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Sheet>
  );
}

function decodeText(buf: ArrayBuffer): string {
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  // OFX brasileiro costuma vir em latin1/cp1252; se houver caractere inválido, decodifica de novo
  return utf8.includes('�') ? new TextDecoder('windows-1252').decode(buf) : utf8;
}


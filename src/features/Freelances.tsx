import { useEffect, useMemo, useState } from 'react';
import { Briefcase, Pencil, Plus } from 'lucide-react';
import { useStore } from '../data/store';
import { usePrefs } from '../ui/prefs';
import { Bar, Empty, Field, Money, Panel, Sheet, useAction } from '../ui/kit';
import { professionalSummary, projectContracted, projectStatus } from '../core/metrics';
import { formatBR, monthLabel } from '../core/dates';
import { formatBRL, parseBRL } from '../core/money';
import { base, projectReceipt, uid } from '../core/ops';
import { alive, type Project, type ProjectStatus } from '../core/types';
import { categoryOptions } from './TxForm';

const STATUS: Record<ProjectStatus, string> = { proposta: 'Proposta', andamento: 'Em andamento', concluido: 'Concluído', cancelado: 'Cancelado' };

export function Freelances() {
  const { data } = useStore();
  const { month, regime } = usePrefs();
  const [form, setForm] = useState<Project | 'new' | null>(null);
  const [receive, setReceive] = useState<Project | null>(null);
  const projects = alive(data.projects).sort((a, b) => (a.status === 'concluido' ? 1 : 0) - (b.status === 'concluido' ? 1 : 0) || (b.startDate ?? '').localeCompare(a.startDate ?? ''));
  const s = useMemo(() => professionalSummary(data, month, regime), [data, month, regime]);

  return (
    <div className="page-cols">
      <div className="col-main">
        <Panel title="Projetos e contratos" action={<button className="btn small" onClick={() => setForm('new')}><Plus size={16} aria-hidden /> Projeto</button>}>
          {projects.length === 0 ? <Empty icon={<Briefcase />} title="Nenhum projeto" text="Cadastre freelances (valor fechado ou por hora) e seu contrato PJ. Os recebimentos viram receitas no ambiente profissional." /> : (
            <ul className="proj-list">
              {projects.map((p) => {
                const st = projectStatus(p, data.transactions);
                return (
                  <li key={p.id} className="proj">
                    <div className="proj-h">
                      <div><strong>{p.client}</strong><span className="muted"> · {p.name}</span></div>
                      <button className="icon-btn" aria-label={`Editar ${p.name}`} onClick={() => setForm(p)}><Pencil size={15} /></button>
                    </div>
                    <div className="proj-tags small">
                      <span className="chip-s">{p.kind === 'pj' ? 'PJ' : p.billing === 'hora' ? `${p.hours}h × ${formatBRL(p.hourlyRate)}` : 'Valor fechado'}</span>
                      <span className={`chip-s ${p.status === 'concluido' ? 'ok' : p.status === 'cancelado' ? '' : 'warn'}`}>{STATUS[p.status]}</span>
                      {p.dueDate && <span className="muted">prazo {formatBR(p.dueDate)}</span>}
                    </div>
                    {p.kind === 'freelance' ? (
                      <>
                        <Bar value={st.received} max={st.contracted} tone="lime" label="Recebido do contratado" />
                        <div className="proj-vals small">
                          <span>Recebido <Money value={st.received} /></span>
                          <span>A receber <b><Money value={st.pending} /></b></span>
                          <span className="muted">de <Money value={st.contracted} /></span>
                        </div>
                      </>
                    ) : <div className="proj-vals small"><span>Recebido no total <Money value={st.received} /></span></div>}
                    {p.status !== 'cancelado' && (p.kind === 'pj' || st.pending > 0) && (
                      <button className="btn small ghost" onClick={() => setReceive(p)}>Registrar recebimento</button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
      <aside className="col-side">
        <Panel title={`Profissional · ${monthLabel(month)}`}>
          <dl className="stats">
            <div><dt>Recebido no mês</dt><dd><Money value={s.received} /></dd></div>
            <div><dt>Remuneração PJ</dt><dd><Money value={s.pj} /></dd></div>
            <div><dt>Freelances</dt><dd><Money value={s.freelance} /></dd></div>
            <div><dt>Despesas profissionais</dt><dd><Money value={s.expense} /></dd></div>
            <div className="strong"><dt>Resultado líquido</dt><dd><Money value={s.net} sign /></dd></div>
            <div><dt>A receber de freelances</dt><dd><Money value={s.pending} /></dd></div>
          </dl>
          <p className="muted small">Impostos entram no resultado quando lançados como despesa (categoria Obrigações). O Flux não presume alíquotas.</p>
        </Panel>
      </aside>
      <ProjectForm open={!!form} project={form === 'new' ? null : form} onClose={() => setForm(null)} />
      <ReceiveForm project={receive} onClose={() => setReceive(null)} />
    </div>
  );
}

function ProjectForm({ open, onClose, project }: { open: boolean; onClose: () => void; project: Project | null }) {
  const { data, save, remove } = useStore();
  const run = useAction();
  const pjAccounts = alive(data.accounts).filter((a) => !a.archived && a.env === 'profissional');
  const empty = { client: '', name: '', kind: 'freelance' as Project['kind'], billing: 'fixo' as Project['billing'], fixed: '', hours: '', rate: '', status: 'andamento' as ProjectStatus, startDate: '', dueDate: '', accountId: pjAccounts[0]?.id ?? '' };
  const [f, setF] = useState(empty);
  useEffect(() => {
    if (!open) return;
    setF(project ? {
      client: project.client, name: project.name, kind: project.kind, billing: project.billing,
      fixed: project.fixedAmount ? formatBRL(project.fixedAmount).replace('R$ ', '') : '', hours: project.hours ? String(project.hours) : '',
      rate: project.hourlyRate ? formatBRL(project.hourlyRate).replace('R$ ', '') : '', status: project.status,
      startDate: project.startDate ?? '', dueDate: project.dueDate ?? '', accountId: project.accountId ?? '',
    } : empty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project]);
  const preview = f.billing === 'hora' ? Math.round((parseFloat(f.hours.replace(',', '.')) || 0) * (parseBRL(f.rate) ?? 0)) : parseBRL(f.fixed) ?? 0;
  const submit = () => run(async () => {
    if (!f.client.trim()) throw new Error('Informe o cliente.');
    const rec: Project = {
      ...(project ?? base()), client: f.client.trim(), name: f.name.trim() || (f.kind === 'pj' ? 'Contrato PJ' : 'Projeto'),
      kind: f.kind, billing: f.kind === 'pj' ? 'fixo' : f.billing,
      fixedAmount: f.billing === 'fixo' ? parseBRL(f.fixed) ?? 0 : 0,
      hours: f.billing === 'hora' ? parseFloat(f.hours.replace(',', '.')) || 0 : 0,
      hourlyRate: f.billing === 'hora' ? parseBRL(f.rate) ?? 0 : 0,
      status: f.status, startDate: f.startDate || null, dueDate: f.dueDate || null, accountId: f.accountId || null,
    };
    await save('projects', [rec]);
    onClose();
  }, project ? 'Projeto atualizado' : 'Projeto criado');
  return (
    <Sheet open={open} onClose={onClose} title={project ? 'Editar projeto' : 'Novo projeto'}
      footer={<>{project && <button className="btn danger" onClick={() => run(async () => { await remove('projects', [project.id]); onClose(); }, 'Projeto excluído')}>Excluir</button>}<button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={submit}>Salvar</button></>}>
      <div className="row2">
        <Field label="Cliente">{(id) => <input id={id} value={f.client} onChange={(e) => setF({ ...f, client: e.target.value })} />}</Field>
        <Field label="Projeto">{(id) => <input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
      </div>
      <div className="row2">
        <Field label="Tipo">{(id) => <select id={id} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Project['kind'] })}><option value="freelance">Freelance</option><option value="pj">Remuneração PJ</option></select>}</Field>
        <Field label="Situação">{(id) => <select id={id} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as ProjectStatus })}>{Object.entries(STATUS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</Field>
      </div>
      {f.kind === 'freelance' && (
        <>
          <Field label="Cobrança">{(id) => <select id={id} value={f.billing} onChange={(e) => setF({ ...f, billing: e.target.value as Project['billing'] })}><option value="fixo">Valor fechado</option><option value="hora">Por hora</option></select>}</Field>
          {f.billing === 'fixo'
            ? <Field label="Valor contratado">{(id) => <input id={id} inputMode="decimal" placeholder="0,00" value={f.fixed} onChange={(e) => setF({ ...f, fixed: e.target.value })} />}</Field>
            : <div className="row2">
                <Field label="Horas">{(id) => <input id={id} inputMode="decimal" value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} />}</Field>
                <Field label="Valor da hora">{(id) => <input id={id} inputMode="decimal" placeholder="0,00" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} />}</Field>
              </div>}
          <p className="hint">Total contratado: <b>{formatBRL(preview)}</b></p>
        </>
      )}
      <div className="row2">
        <Field label="Início">{(id) => <input id={id} type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} />}</Field>
        <Field label="Prazo">{(id) => <input id={id} type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} />}</Field>
      </div>
      <Field label="Conta de recebimento">{(id) => <select id={id} value={f.accountId} onChange={(e) => setF({ ...f, accountId: e.target.value })}><option value="">Escolha…</option>{pjAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}</Field>
      {pjAccounts.length === 0 && <p className="hint warn-box">Cadastre uma conta no ambiente Profissional para receber.</p>}
    </Sheet>
  );
}

function ReceiveForm({ project, onClose }: { project: Project | null; onClose: () => void }) {
  const { data, save } = useStore();
  const { todayDate } = usePrefs();
  const run = useAction();
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayDate);
  const [acc, setAcc] = useState('');
  const [cat, setCat] = useState('');
  const [eventKey, setEventKey] = useState('');
  const pjAccounts = alive(data.accounts).filter((a) => !a.archived && a.env === 'profissional');
  const cats = categoryOptions(data.categories, 'profissional', 'receita');
  useEffect(() => {
    if (!project) return;
    const st = projectStatus(project, data.transactions);
    setAmount(project.kind === 'freelance' ? formatBRL(st.pending).replace('R$ ', '') : '');
    setDate(todayDate);
    setAcc(project.accountId ?? pjAccounts[0]?.id ?? '');
    const want = project.kind === 'pj' ? 'Remuneração PJ' : project.billing === 'hora' ? 'Freelance por hora' : 'Freelance por projeto';
    setCat(cats.find((c) => c.label === want)?.id ?? cats[0]?.id ?? '');
    setEventKey(uid()); // uma chave por abertura do formulário: clicar duas vezes em "Confirmar" não duplica
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);
  if (!project) return null;
  const contracted = projectContracted(project);
  const submit = () => run(async () => {
    const cents = parseBRL(amount);
    if (!cents || cents <= 0) throw new Error('Informe o valor recebido.');
    if (!acc) throw new Error('Escolha a conta.');
    await save('transactions', [projectReceipt({ eventKey, projectId: project.id, accountId: acc, date, amount: cents, description: `${project.client} · ${project.name}`, categoryId: cat || null })]);
    onClose();
  }, 'Recebimento registrado');
  return (
    <Sheet open onClose={onClose} title={`Recebimento · ${project.client}`}
      footer={<><button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={submit}>Confirmar</button></>}>
      {project.kind === 'freelance' && <p className="hint">Contratado {formatBRL(contracted)}. Pode ser um recebimento parcial.</p>}
      <div className="amount-in receita"><span aria-hidden>R$</span><input aria-label="Valor recebido" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      <div className="row2">
        <Field label="Conta">{(id) => <select id={id} value={acc} onChange={(e) => setAcc(e.target.value)}>{pjAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}</Field>
        <Field label="Data">{(id) => <input id={id} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
      </div>
      <Field label="Categoria">{(id) => <select id={id} value={cat} onChange={(e) => setCat(e.target.value)}>{cats.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>}</Field>
    </Sheet>
  );
}

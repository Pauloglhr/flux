/**
 * Testes de importação com dados SINTÉTICOS no mesmo formato dos arquivos reais
 * (Nubank PDF/CSV e BB PDF de dez/2026). Os arquivos reais do titular não ficam no repositório.
 */
import { describe, expect, it } from 'vitest';
import { installmentOf, merchantKey, money, rowsFromItems, inferYear } from '../src/import/text';
import { isOfx, parseNubankCsv, parseOfx, parsePdfLines } from '../src/import/parsers';
import { buildProposal, buildRecords, resolveInvoiceMonth, statementSum, type Target } from '../src/import/reconcile';
import { suggestCategory } from '../src/import/categorize';
import { defaultCategories } from '../src/data/seed';
import { base, simpleTx } from '../src/core/ops';
import { emptyData, type Card, type DataSet, type Transaction } from '../src/core/types';
import { invoiceSummary } from '../src/core/cards';
import type { ParsedStatement, TextLine } from '../src/import/types';

const L = (page: number, ...cells: string[]): TextLine => ({ page, cells, text: cells.join(' ') });

/* --------------------------------------------------------------- fixtures */

const NUBANK_PDF: TextLine[] = [
  L(1, 'Olá, Fulano.'), L(1, 'Data de vencimento: 07 DEZ 2026'),
  L(3, 'Nu Pagamentos S.A.'),
  L(4, 'RESUMO DA FATURA ATUAL'),
  L(4, 'Total de compras de todos os cartões, 30 OUT a 29 NOV', 'R$ 330,50'),
  L(4, 'Outros lançamentos', '−R$ 0,50'),
  L(5, 'FATURA 07 DEZ 2026', 'EMISSÃO E ENVIO 29 NOV 2026'),
  L(5, 'TRANSAÇÕES', 'DE 30 OUT A 29 NOV'),
  L(5, 'Fulano de Tal', 'R$ 330,00'),
  L(5, '30 OUT', '•••• 1111', 'Loja Alfa - Parcela 4/5', 'R$ 40,00'),
  L(5, '30 OUT', '•••• 1111', 'Loja Alfa - Parcela 2/5', 'R$ 10,00'),
  L(5, '30 OUT', '•••• 1111', 'Ig *Servicos - Parcela 2/3', 'R$ 30,00'),
  L(5, '03 NOV', 'Desconto Antecipação Ig *Servicos', '−R$ 0,50'),
  L(5, '03 NOV', '•••• 1111', 'Antecipada - Ig *Servicos - Parcela 3/3', 'R$ 30,00'),
  L(5, '05 NOV', '•••• 1111', 'Dl *Uberrides', 'R$ 20,00'),
  L(5, '05 NOV', '•••• 1111', 'Dl *Uberrides', 'R$ 20,00'),
  L(6, '11 NOV', '•••• 1111', 'Mercadolivre*Vendedor - Parcela 1/2', 'R$ 43,26'),
  L(6, '14 NOV', '•••• 1111', 'Mp *Barbearia', 'R$ 137,24'),
  L(6, 'Pagamentos', '-R$ 500,00'),
  L(6, '03 NOV', 'Pagamento em 03 NOV', '−R$ 500,00'),
];

const BB_PDF: TextLine[] = [
  L(1, 'Olá, Fulano, esta é sua fatura de', 'OUROCARD FACIL VISA', 'Final 9999'),
  L(1, 'Vencimento'), L(1, '06/12/2026', 'Pagamentos/Créditos', 'R$ -100,00'),
  L(1, 'Compras nacionais', 'R$ 150,00'), L(1, 'Compras internacionais', 'R$ 0,00'), L(1, 'Tarifas, encargos e multas', 'R$ 0,00'),
  L(2, 'Fatura fechada em', '25/11/2026'),
  L(2, 'Lançamentos nesta fatura'),
  L(2, 'Data', 'Descrição', 'País', 'Valor'),
  L(2, 'SALDO FATURA ANTERIOR', 'BR', 'R$ 100,00'),
  L(2, 'Pagamentos/Créditos'),
  L(2, '03/11', 'PGTO. CASH AG.', '0000 000000000 000', 'BR', 'R$ -100,00'),
  L(2, 'Serviços'),
  L(2, '11/11', 'LOJA BR', '*Loja BR Sao Paulo', 'BR', 'R$ 50,00'),
  L(2, 'Compras parceladas'),
  L(2, '21/05', 'MP*LOJAX PARC 06/12 OSASCO', 'BR', 'R$ 60,00'),
  L(2, '10/12', 'CURSO ONLINE PARC 03/12 SAO PAULO', 'BR', 'R$ 40,00'),
  L(2, 'Total da Fatura', 'R$ 150,00'),
  L(2, 'bb.com.br'),
];

const NUBANK_CSV = `date,title,amount
2026-12-15,Uber Uber *Trip Help.U,"38,11"
2026-12-09,IOF de compra internacional,"4,00"
2026-12-07,Pagamento recebido,"- 50,00"
2026-12-05,Supermercado Bom Preço,"13,23"
2026-11-29,Loja Alfa - Parcela 5/5,"40,00"
2026-11-29,Loja Alfa - Parcela 3/5,"10,00"
2026-11-29,Mercadolivre*Vendedor - Parcela 2/2,"43,25"
`;

const OFX = `OFXHEADER:100
DATA:OFXSGML
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>0260<ACCTID>12345-6</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261210120000[-3:BRT]<TRNAMT>-25.90<FITID>abc1<MEMO>Compra no débito - Padaria</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261205<TRNAMT>1800.00<FITID>abc2<MEMO>Transferência recebida - Cliente</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261207<TRNAMT>-1035,12<FITID>abc3<MEMO>Pagamento de fatura</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

function setup(): { d: DataSet; nu: Card; bb: Card } {
  const d = emptyData();
  d.categories = defaultCategories();
  d.accounts = [{ ...base('conta'), name: 'Conta', institution: 'Nubank', env: 'pessoal', kind: 'corrente', color: '#000', openingBalance: 0, openingDate: '2026-01-01', archived: false }];
  const nu: Card = { ...base('nu'), name: 'Nubank', institution: 'Nubank', env: 'pessoal', last4: '', limit: 500000, closingDay: 30, dueDay: 7, payAccountId: 'conta', color: '#000', archived: false };
  const bb: Card = { ...base('bb'), name: 'Ourocard', institution: 'Banco do Brasil', env: 'pessoal', last4: '9999', limit: 200000, closingDay: 25, dueDay: 6, payAccountId: 'conta', color: '#000', archived: false };
  d.cards = [nu, bb];
  return { d, nu, bb };
}

function importInto(d: DataSet, st: ParsedStatement, card: Card) {
  const m = resolveInvoiceMonth(st, card);
  const target: Target = { type: 'card', card };
  const props = buildProposal(st, target, m, d);
  const res = buildRecords(props, target, st, 'arquivo', d, m);
  const map = new Map(d.transactions.map((t) => [t.id, t]));
  for (const t of [...res.create, ...res.update]) map.set(t.id, t);
  d.transactions = [...map.values()];
  d.rules = [...d.rules, ...res.rules];
  return { m, props, res };
}

/* -------------------------------------------------------------- utilitários */

describe('texto', () => {
  it('lê valores brasileiros em todas as variações dos bancos', () => {
    expect(money('R$ 1.208,12')).toBe(120812);
    expect(money('−R$ 0,50')).toBe(-50);
    expect(money('-R$ 991,28')).toBe(-99128);
    expect(money('R$ -150,01')).toBe(-15001);
    expect(money('- 50,00')).toBe(-5000);
    expect(money('3,91')).toBe(391);
    expect(money('BR')).toBeNull();
  });
  it('reconhece parcelas nos formatos Nubank e BB', () => {
    expect(installmentOf('Gowd - Parcela 4/5')).toEqual({ k: 4, n: 5 });
    expect(installmentOf('MP*ALIEXPRESS PARC 06/12 OSASCO')).toEqual({ k: 6, n: 12 });
    expect(installmentOf('Uber *Trip')).toBeNull();
  });
  it('normaliza estabelecimentos com prefixos de adquirente', () => {
    expect(merchantKey('Ec *Mp*Melimais')).toBe(merchantKey('Mp *Melimais'));
    expect(merchantKey('Mercadolivre*Mercadol - Parcela 2/2')).toBe(merchantKey('Mercadolivre*Mercadol - Parcela 1/2'));
  });
  it('infere o ano pela data de fechamento (compra parcelada de meses atrás e virada de ano)', () => {
    expect(inferYear(21, 5, '2026-11-25')).toBe('2026-05-21');
    expect(inferYear(10, 12, '2026-11-25')).toBe('2025-12-10');
    expect(inferYear(28, 12, '2027-01-03')).toBe('2026-12-28');
  });
  it('reconstrói linhas a partir das posições do pdf.js', () => {
    const rows = rowsFromItems(1, [
      { str: 'R$ 10,00', x: 500, y: 700 }, { str: '30 OUT', x: 40, y: 700.8 }, { str: 'Loja', x: 120, y: 699.5 },
      { str: 'Outra linha', x: 40, y: 680 },
    ]);
    expect(rows.map((r) => r.cells)).toEqual([['30 OUT', 'Loja', 'R$ 10,00'], ['Outra linha']]);
  });
});

/* --------------------------------------------------------------- leitores */

describe('leitores', () => {
  it('Nubank PDF: vencimento, final do cartão, tipos e total conferido', () => {
    const st = parsePdfLines(NUBANK_PDF);
    expect(st.source).toBe('nubank-pdf');
    expect(st.dueDate).toBe('2026-12-07');
    expect(st.closingDate).toBe('2026-11-29');
    expect(st.last4).toBe('1111');
    expect(st.declaredTotal).toBe(33000);
    expect(statementSum(st)).toBe(33000);
    expect(st.warnings).toEqual([]);
    expect(st.lines.filter((l) => l.kind === 'pagamento')).toHaveLength(1);
    expect(st.lines.find((l) => l.kind === 'credito')?.amount).toBe(50);
    expect(st.lines.find((l) => l.description.startsWith('Loja Alfa - Parcela 4/5'))?.dateIsPurchase).toBe(false);
  });
  it('BB PDF: vencimento depois do fechamento, coluna País removida, saldo anterior ignorado', () => {
    const st = parsePdfLines(BB_PDF);
    expect(st.source).toBe('bb-pdf');
    expect(st.dueDate).toBe('2026-12-06');
    expect(st.closingDate).toBe('2026-11-25');
    expect(st.last4).toBe('9999');
    expect(st.lines).toHaveLength(4);
    expect(st.lines[0].kind).toBe('pagamento');
    expect(st.lines[1].description).toBe('LOJA BR *Loja BR Sao Paulo');
    expect(st.lines[3].date).toBe('2025-12-10'); // parcela de compra do ano anterior
    expect(statementSum(st)).toBe(st.declaredTotal);
  });
  it('Nubank CSV: valores com vírgula, IOF como encargo, pagamento separado', () => {
    const st = parseNubankCsv(NUBANK_CSV);
    expect(st.lines).toHaveLength(7);
    expect(st.lines.find((l) => /IOF/.test(l.description))?.kind).toBe('encargo');
    expect(st.lines.find((l) => /Pagamento/.test(l.description))?.kind).toBe('pagamento');
    expect(st.lines[0].amount).toBe(3811);
  });
  it('OFX: extrato de conta com FITID, ponto ou vírgula decimal', () => {
    expect(isOfx(OFX)).toBe(true);
    const st = parseOfx(OFX);
    expect(st.type).toBe('extrato');
    expect(st.institution).toBe('Nubank');
    expect(st.lines.map((l) => [l.kind, l.amount])).toEqual([['despesa', 2590], ['receita', 180000], ['despesa', 103512]]);
    expect(st.lines[0].bankId).toBe('12345-6:abc1');
    expect(st.lines[0].date).toBe('2026-12-10');
  });
  it('PDF de banco desconhecido ou sem texto dá erro claro', () => {
    expect(() => parsePdfLines([])).toThrow(/não tem texto/);
    expect(() => parsePdfLines([L(1, 'Banco Qualquer'), L(1, 'Fatura')])).toThrow(/Ainda não reconheço/);
  });
});

/* ------------------------------------------------------------- conciliação */

describe('conciliação', () => {
  it('fatura importada fica com o mesmo total do arquivo; pagamentos vêm desmarcados', () => {
    const { d, nu } = setup();
    const st = parsePdfLines(NUBANK_PDF);
    const { m, props } = importInto(d, st, nu);
    expect(m).toBe('2026-12');
    expect(invoiceSummary(nu, '2026-12', d.transactions).total).toBe(33000);
    expect(props.find((p) => p.line.kind === 'pagamento')?.include).toBe(false);
  });

  it('duas compras reais iguais no mesmo dia são mantidas', () => {
    const { d, nu } = setup();
    importInto(d, parsePdfLines(NUBANK_PDF), nu);
    expect(d.transactions.filter((t) => t.description === 'Dl *Uberrides')).toHaveLength(2);
  });

  it('reimportar o mesmo arquivo não cria nada', () => {
    const { d, nu } = setup();
    const st = parsePdfLines(NUBANK_PDF);
    importInto(d, st, nu);
    const before = d.transactions.length;
    const { res } = importInto(d, st, nu);
    expect(res.create).toHaveLength(0);
    expect(d.transactions.length).toBe(before);
  });

  it('parcela k/n cria só as parcelas k..n; parcela antecipada não duplica', () => {
    const { d, nu } = setup();
    importInto(d, parsePdfLines(NUBANK_PDF), nu);
    const alfa4 = d.transactions.filter((t) => t.description === 'Loja Alfa' && t.installments === 5 && t.amount === 4000);
    expect(alfa4.map((t) => `${t.installment}@${t.invoiceMonth}`).sort()).toEqual(['4@2026-12', '5@2027-01']);
    const serv = d.transactions.filter((t) => /Servicos/.test(t.description) && t.kind === 'despesa');
    expect(serv.map((t) => `${t.installment}@${t.invoiceMonth}`).sort()).toEqual(['2@2026-12', '3@2026-12']);
  });

  it('próxima fatura (CSV) reconhece as parcelas que continuam e ajusta centavos', () => {
    const { d, nu } = setup();
    importInto(d, parsePdfLines(NUBANK_PDF), nu);
    const { m, props, res } = importInto(d, parseNubankCsv(NUBANK_CSV), nu);
    expect(m).toBe('2027-01');
    const cont = props.filter((p) => p.status === 'parcela-existente');
    expect(cont).toHaveLength(3);
    expect(res.update).toHaveLength(1);
    expect(res.update[0].amount).toBe(4325);
    // a fatura de janeiro no Flux = o que o CSV lista (sem pagamentos)
    expect(invoiceSummary(nu, '2027-01', d.transactions).total).toBe(statementSum(parseNubankCsv(NUBANK_CSV)));
  });

  it('compra lançada à mão é reconhecida como duplicada (data ±3 dias, nome parecido)', () => {
    const { d, nu } = setup();
    const manual: Transaction = { ...simpleTx({ kind: 'despesa', env: 'pessoal', date: '2026-11-15', amount: 13724, description: 'Barbearia', categoryId: null, accountId: null }), cardId: 'nu', invoiceMonth: '2026-12', method: 'credito' };
    d.transactions.push(manual);
    const { props } = importInto(d, parsePdfLines(NUBANK_PDF), nu);
    const p = props.find((x) => x.line.description === 'Mp *Barbearia')!;
    expect(p.status).toBe('duplicada');
    expect(p.include).toBe(false);
    expect(invoiceSummary(nu, '2026-12', d.transactions).total).toBe(33000);
  });

  it('BB: parcela de compra antiga gera as futuras até a última', () => {
    const { d, bb } = setup();
    importInto(d, parsePdfLines(BB_PDF), bb);
    const lojax = d.transactions.filter((t) => /LOJAX/.test(t.description));
    expect(lojax).toHaveLength(7); // 6/12 .. 12/12
    expect(lojax.find((t) => t.installment === 12)?.invoiceMonth).toBe('2027-06');
    expect(invoiceSummary(bb, '2026-12', d.transactions).total).toBe(15000);
  });

  it('extrato OFX: ID do banco impede duplicar e pagamento de fatura vem desmarcado', () => {
    const { d } = setup();
    const acc = d.accounts[0];
    const st = parseOfx(OFX);
    const target: Target = { type: 'account', account: acc };
    const props = buildProposal(st, target, null, d);
    expect(props.find((p) => /fatura/i.test(p.line.description))?.include).toBe(false);
    const res = buildRecords(props, target, st, 'x.ofx', d, null);
    expect(res.create).toHaveLength(2);
    d.transactions.push(...res.create);
    const again = buildProposal(st, target, null, d);
    expect(again.filter((p) => p.status === 'ja-importada')).toHaveLength(2);
  });
});

/* -------------------------------------------------------------- categorias */

describe('categorias', () => {
  it('sugere por palavra-chave e aprende com a correção do usuário', () => {
    const { d, nu } = setup();
    const ctx = { rules: d.rules, categories: d.categories, transactions: d.transactions };
    const uber = suggestCategory('Dl *Uberrides', 'pessoal', 'despesa', ctx);
    expect(d.categories.find((c) => c.id === uber.categoryId)?.name).toBe('Aplicativo');
    expect(uber.source).toBe('palavra');

    // usuário escolhe "Lazer" para a barbearia; na próxima importação vira regra
    const st = parsePdfLines(NUBANK_PDF);
    const m = resolveInvoiceMonth(st, nu);
    const target: Target = { type: 'card', card: nu };
    const props = buildProposal(st, target, m, d);
    const lazer = d.categories.find((c) => c.name === 'Lazer' && c.env === 'pessoal')!;
    props.find((p) => p.line.description === 'Mp *Barbearia')!.categoryId = lazer.id;
    const res = buildRecords(props, target, st, 'a', d, m);
    d.rules.push(...res.rules);
    const again = suggestCategory('Mp *Barbearia', 'pessoal', 'despesa', { rules: d.rules, categories: d.categories, transactions: [] });
    expect(again).toEqual({ categoryId: lazer.id, source: 'regra' });
  });
});

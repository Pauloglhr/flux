/**
 * Cliente mínimo da Google Sheets API v4 (REST, direto do navegador com o token do titular).
 * Cada entidade é uma aba; a 1ª linha é o cabeçalho com os nomes dos campos; a coluna A é o id.
 */
import { ENTITIES, emptyData, type DataSet, type EntityName } from '../core/types';
import { META_TAB, SCHEMA, SCHEMA_VERSION, fromRow, toRow } from './schema';

const API = 'https://sheets.googleapis.com/v4/spreadsheets';

export class AuthError extends Error {}
export class RemoteError extends Error {}

type TokenFn = (interactive?: boolean) => Promise<string>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function colLetter(n: number): string {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

export class SheetsClient {
  constructor(private getToken: TokenFn, public spreadsheetId: string | null = null) {}

  /** fetch com novas tentativas limitadas e espera crescente para 429/5xx. */
  private async call<T>(url: string, init: RequestInit = {}, attempt = 0): Promise<T> {
    const token = await this.getToken(false);
    let res: Response;
    try {
      res = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
    } catch {
      throw new RemoteError('Sem conexão com o Google.');
    }
    if (res.status === 401) throw new AuthError('Sessão do Google expirada. Entre novamente.');
    if (res.status === 403) throw new AuthError('Sem permissão para acessar a planilha.');
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      await sleep(2 ** attempt * 1000 + Math.random() * 300);
      return this.call<T>(url, init, attempt + 1);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new RemoteError(`Google Sheets respondeu ${res.status}. ${body.slice(0, 200)}`);
    }
    return res.json() as Promise<T>;
  }

  private get id(): string {
    if (!this.spreadsheetId) throw new RemoteError('Nenhuma planilha vinculada.');
    return this.spreadsheetId;
  }

  /** Cria uma planilha dedicada com todas as abas e cabeçalhos. Não toca em nenhuma planilha existente. */
  async createSpreadsheet(title = 'Flux — dados'): Promise<{ id: string; url: string }> {
    const tabs = [...ENTITIES.map((e) => SCHEMA[e].tab), META_TAB];
    const created = await this.call<{ spreadsheetId: string; spreadsheetUrl: string }>(API, {
      method: 'POST',
      body: JSON.stringify({
        properties: { title, locale: 'pt_BR', timeZone: 'America/Fortaleza' },
        sheets: tabs.map((t) => ({ properties: { title: t, gridProperties: { frozenRowCount: 1 } } })),
      }),
    });
    this.spreadsheetId = created.spreadsheetId;
    const data = ENTITIES.map((e) => ({ range: `${SCHEMA[e].tab}!A1`, values: [SCHEMA[e].fields.map((f) => f[0])] }));
    data.push({ range: `${META_TAB}!A1`, values: [['chave', 'valor'], ['schemaVersion', String(SCHEMA_VERSION)], ['criadoEm', new Date().toISOString()]] as never });
    await this.call(`${API}/${this.id}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data }) });
    return { id: created.spreadsheetId, url: created.spreadsheetUrl };
  }

  async url(): Promise<string> {
    return `https://docs.google.com/spreadsheets/d/${this.id}/edit`;
  }

  /** Lê todas as abas de uma vez (uma única requisição). */
  async readAll(): Promise<{ data: DataSet; invalidRows: number; schemaVersion: number }> {
    const ranges = [...ENTITIES.map((e) => `${SCHEMA[e].tab}!A:ZZ`), `${META_TAB}!A:B`];
    const qs = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join('&');
    const res = await this.call<{ valueRanges: { values?: unknown[][] }[] }>(
      `${API}/${this.id}/values:batchGet?${qs}&valueRenderOption=UNFORMATTED_VALUE`,
    );
    const data = emptyData();
    let invalidRows = 0;
    ENTITIES.forEach((e, i) => {
      const rows = res.valueRanges[i]?.values ?? [];
      const header = (rows[0] ?? []).map(String);
      for (const row of rows.slice(1)) {
        if (!row.length || row.every((c) => c === '')) continue;
        const rec = fromRow(e, header, row);
        if (rec) (data[e] as unknown[]).push(rec); else invalidRows++;
      }
    });
    const meta = res.valueRanges[ENTITIES.length]?.values ?? [];
    const sv = Number(meta.find((r) => r[0] === 'schemaVersion')?.[1] ?? 0);
    return { data, invalidRows, schemaVersion: sv };
  }

  /**
   * Grava registros por id (upsert): atualiza a linha existente ou acrescenta no fim.
   * Repetir a mesma chamada é seguro (idempotente). Se a versão na planilha for mais nova,
   * o registro é devolvido como conflito e não sobrescreve.
   */
  async upsert(entity: EntityName, records: Record<string, unknown>[]): Promise<{ written: string[]; conflicts: string[] }> {
    if (!records.length) return { written: [], conflicts: [] };
    const { tab, fields } = SCHEMA[entity];
    const versionCol = fields.findIndex((f) => f[0] === 'version');
    const lastCol = colLetter(fields.length);
    const current = await this.call<{ values?: unknown[][] }>(
      `${API}/${this.id}/values/${encodeURIComponent(`${tab}!A:${lastCol}`)}?valueRenderOption=UNFORMATTED_VALUE`,
    );
    const rows = current.values ?? [];
    const rowOf = new Map<string, { row: number; version: number }>();
    rows.forEach((r, i) => { if (i > 0 && r[0]) rowOf.set(String(r[0]), { row: i + 1, version: Number(r[versionCol] ?? 0) }); });

    const updates: { range: string; values: unknown[][] }[] = [];
    const appends: unknown[][] = [];
    const written: string[] = [], conflicts: string[] = [];
    for (const rec of records) {
      const id = String(rec.id);
      const existing = rowOf.get(id);
      if (existing) {
        if (existing.version > Number(rec.version)) { conflicts.push(id); continue; }
        updates.push({ range: `${tab}!A${existing.row}:${lastCol}${existing.row}`, values: [toRow(entity, rec)] });
      } else {
        appends.push(toRow(entity, rec));
      }
      written.push(id);
    }
    if (updates.length) {
      await this.call(`${API}/${this.id}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data: updates }) });
    }
    if (appends.length) {
      await this.call(
        `${API}/${this.id}/values/${encodeURIComponent(`${tab}!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
        { method: 'POST', body: JSON.stringify({ values: appends }) },
      );
    }
    return { written, conflicts };
  }

  /**
   * Migração versionada do esquema. Antes de qualquer mudança, cria uma cópia de segurança no Drive.
   * Só ACRESCENTA: abas que faltam e colunas novas no fim do cabeçalho. Nenhum dado existente é alterado.
   */
  async ensureSchema(): Promise<{ migrated: boolean; from: number; backupId?: string }> {
    const meta = await this.call<{ values?: unknown[][] }>(`${API}/${this.id}/values/${encodeURIComponent(`${META_TAB}!A:B`)}`);
    const rows = meta.values ?? [];
    const vRow = rows.findIndex((r) => r[0] === 'schemaVersion');
    const from = vRow >= 0 ? Number(rows[vRow][1] ?? 0) : 0;
    if (from >= SCHEMA_VERSION) return { migrated: false, from };

    const backupId = await this.backup();
    const info = await this.call<{ sheets: { properties: { title: string } }[] }>(`${API}/${this.id}?fields=sheets.properties.title`);
    const existing = new Set(info.sheets.map((x) => x.properties.title));
    const missing = ENTITIES.map((e) => SCHEMA[e].tab).filter((t) => !existing.has(t));
    if (missing.length) {
      await this.call(`${API}/${this.id}:batchUpdate`, {
        method: 'POST',
        body: JSON.stringify({ requests: missing.map((title) => ({ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } })) }),
      });
    }
    const data: { range: string; values: unknown[][] }[] = ENTITIES.map((e) => ({ range: `${SCHEMA[e].tab}!A1`, values: [SCHEMA[e].fields.map((f) => f[0])] }));
    const metaRow = vRow >= 0 ? vRow + 1 : rows.length + 1;
    data.push({ range: `${META_TAB}!A${metaRow}`, values: [['schemaVersion', String(SCHEMA_VERSION)]] });
    data.push({ range: `${META_TAB}!A${Math.max(rows.length, metaRow) + 1}`, values: [[`migracao_${from}_${SCHEMA_VERSION}`, `${new Date().toISOString()} · backup ${backupId}`]] });
    await this.call(`${API}/${this.id}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data }) });
    return { migrated: true, from, backupId };
  }

  /** Backup privado: cópia completa da planilha no Drive do titular (antes de migrações, por exemplo). */
  async backup(): Promise<string> {
    const token = await this.getToken(false);
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${this.id}/copy`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `Flux — backup ${new Date().toISOString().slice(0, 16).replace('T', ' ')}` }),
    });
    if (!res.ok) throw new RemoteError('Não foi possível criar o backup no Drive.');
    return ((await res.json()) as { id: string }).id;
  }
}

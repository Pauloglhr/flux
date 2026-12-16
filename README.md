# Flux

Controle financeiro pessoal e profissional (PJ + freelances), instalável no celular e no desktop.
Os dados ficam numa planilha Google Sheets no seu Drive. O app funciona offline depois do primeiro acesso.

![Início](docs/inicio-desktop.png)

## Rodar localmente

```bash
npm ci
npm run dev            # http://localhost:5173
npm test               # testes do núcleo financeiro e da sincronização
npm run build          # build de produção em dist/
```

Sem configurar o Google, o app abre em **modo somente neste aparelho** (dados no IndexedDB do navegador).
Para ver com dados fictícios: `http://localhost:5173/?demo=1` (banco separado, com aviso fixo na tela).

## Configurar o login Google (uma vez, cerca de 10 minutos)

1. Acesse <https://console.cloud.google.com/> e crie um projeto (ex.: `flux`).
2. **APIs e serviços → Biblioteca**: ative **Google Sheets API** e **Google Drive API**.
3. **Tela de consentimento OAuth** (Google Auth Platform):
   - Tipo de usuário: **Externo**. Status: deixe em **Teste**.
   - Em **Usuários de teste**, adicione o seu e-mail.
   - Escopos: `.../auth/drive.file`, `openid` e `email`.
4. **Credenciais → Criar credenciais → ID do cliente OAuth → Aplicativo da Web**.
   Em **Origens JavaScript autorizadas**, adicione:
   - `http://localhost:5173` (desenvolvimento)
   - `https://SEU_USUARIO.github.io` (se publicar no GitHub Pages)
5. Copie `.env.example` para `.env.local` e preencha `VITE_GOOGLE_CLIENT_ID` e `VITE_ALLOWED_EMAIL`.
6. `npm run dev`, clique em **Entrar com Google** e depois em **Criar planilha nova**.

### Por que `drive.file`
É o menor escopo que funciona. Com ele, o Flux só enxerga as planilhas que ele mesmo criou no seu Drive,
e nenhum outro arquivo seu. No segundo aparelho, o app encontra a planilha sozinho depois do login.

### Segurança, em resumo
- Nenhum segredo fica no cliente: o login usa o modelo de token do Google Identity Services, e o token (cerca de 1 h) fica só na memória.
- Quem garante o acesso é o Google: só a sua conta tem permissão na planilha. `VITE_ALLOWED_EMAIL` serve só para recusar outras contas no app.
- Dados gravados na planilha com `valueInputOption=RAW`, então texto nunca vira fórmula.
- O PIN guarda apenas um hash PBKDF2. Ele é curto (4 ou 6 dígitos) e protege contra quem pegar o aparelho desbloqueado, não contra quem copiar os arquivos do navegador.

## Publicar (GitHub Pages, gratuito)

1. Crie um repositório (privado ou público) e envie o código.
2. **Settings → Pages → Source: GitHub Actions**.
3. **Settings → Secrets and variables → Actions → Variables**: crie `VITE_GOOGLE_CLIENT_ID` e `VITE_ALLOWED_EMAIL`.
4. Faça push na `main`. O workflow `.github/workflows/deploy.yml` roda os testes, gera o build e publica em `https://SEU_USUARIO.github.io/NOME_DO_REPO/`.
5. Adicione essa origem no cliente OAuth (passo 4 acima).

Observação: num repositório público, o e-mail de `VITE_ALLOWED_EMAIL` fica visível no código publicado.

## Instalar no celular e no desktop

- **Android (Chrome):** abra o endereço publicado → menu ⋮ → **Instalar app**.
- **iPhone (Safari):** Compartilhar → **Adicionar à Tela de Início**.
- **Desktop (Chrome/Edge):** ícone de instalar na barra de endereço.

## Importar faturas e extratos

Em **Transações → ícone de upload**, ou em **Contas e cartões → fatura → Importar fatura**:

| Banco | Formato |
|---|---|
| Nubank | PDF da fatura fechada, CSV exportado pelo app |
| Banco do Brasil (Ourocard) | PDF da fatura (com ou sem senha) |
| Qualquer banco | OFX (extrato de conta ou fatura) |

O arquivo é lido no próprio aparelho. Antes de gravar, você revisa cada linha: o que é novo, o que já
estava lançado, as parcelas que continuam de faturas anteriores e os pagamentos. Reimportar o mesmo
arquivo não duplica nada, e cada importação pode ser desfeita em **Configurações → Importações**.

## Backup e restauração

- **Backup no Drive** (Configurações): cria uma cópia completa da planilha no seu Drive.
- **Baixar backup (JSON)**: arquivo local com todos os registros.
- **Restaurar backup**: aplica um JSON por cima, substituindo registros com o mesmo ID e sem apagar nada.

## Estrutura

```
src/core/      regras financeiras puras (centavos, datas civis, cartões, métricas) + testes
src/data/      IndexedDB, fila offline, cliente Google Sheets, login, PIN, sincronização
src/features/  telas
src/ui/        componentes, preferências, roteamento
tests/         vitest
```

## Esquema da planilha

Uma aba por entidade, com cabeçalho na linha 1 e o `id` na coluna A: `contas`, `cartoes`, `categorias`,
`transacoes`, `projetos`, `orcamentos`, `metas`, `aportes`, `_meta`. O dicionário completo de campos
está em `src/data/schema.ts`. Valores monetários são centavos inteiros, datas são ISO (`AAAA-MM-DD`) e
nada é apagado de verdade: a exclusão preenche `deletedAt`.

Edite os dados pelo app. Mudanças feitas direto na planilha são lidas na próxima sincronização, e
linhas com formato inválido são ignoradas, com um aviso.

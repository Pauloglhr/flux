# STATUS do Flux

Última atualização: 15/12/2026 · versão 0.2.0 (importação de faturas e extratos)

## Escopo deste marco
Combinado com o titular: um meio-termo entre o MVP enxuto e a especificação completa, para uso próprio.

| Área | Situação |
|---|---|
| Núcleo financeiro (centavos, datas civis, ambientes, transferências) | Implementado e testado |
| Cartões: ciclos, faturas, parcelas, pagamento parcial, estornos, limite | Implementado e testado |
| Três leituras: por fatura (padrão), competência, caixa com rateio determinístico | Implementado e testado |
| Freelances: valor fechado ou por hora, recebimento parcial idempotente, PJ separado | Implementado e testado |
| Orçamentos por categoria/geral, projeção de estouro | Implementado e testado |
| Metas com reserva virtual, aporte mensal necessário, simulação | Implementado e testado |
| "Disponível para gastar" (conservador) e margem diária | Implementado e testado |
| Contas a vencer (7/15/30 dias), atraso derivado do vencimento | Implementado |
| Login Google (GIS, drive.file) + planilha dedicada + sincronização | Implementado, **sem validação com conta real** |
| Fila offline (criar offline, editar/excluir só online), idempotência, conflito de versão | Implementado e testado (com remoto em memória) |
| PWA instalável, service worker só com o app shell | Implementado; instalação real não testada |
| PIN (PBKDF2, bloqueio progressivo, inatividade, bloqueio manual), modo privacidade | Implementado |
| Temas claro/escuro, sidebar desktop, navegação inferior mobile | Implementado e conferido em 390 px e 1280 px |
| Lixeira com desfazer (exclusão lógica), backup JSON, backup no Drive | Implementado |
| Transições entre módulos (View Transitions, deslize no mobile) | Implementado |
| **Importação**: PDF Nubank, PDF Banco do Brasil (Ourocard), CSV Nubank, OFX genérico | Implementado; PDFs/CSV **validados com arquivos reais** (dez/2026); OFX só com arquivo sintético |
| Conciliação: duplicados, parcelas existentes, antecipação, reimportação idempotente, conferência do total | Implementado e testado |
| Categorias aprendidas por estabelecimento (regras) + palavras-chave | Implementado e testado |
| Desfazer importação (lote) e histórico em Configurações | Implementado |
| Migração de esquema v1 → v2 com backup no Drive antes | Implementado e testado (com remoto simulado); **não validado na planilha real** |

## Fora deste marco (próximos)
1. Recorrências e assinaturas (geração única por ocorrência, editar esta ou as próximas)
2. Central de notificações interna (vencimentos, faturas, atrasos, recebimentos pendentes)
3. Relatórios: comparação entre períodos, médias de 3/6/12 meses, essenciais × não essenciais
4. Texto livre ("gastei 120 ontem no Nubank em 2x") com prévia editável
5. Importação: Itaú e Mercado Pago (aguardando arquivos de exemplo); CSV/OFX de extrato de conta de cada banco
6. Dívidas/empréstimos e divisão de despesas
7. Push com o app fechado: exige um servidor para agendar e assinar mensagens; não há no plano gratuito atual
8. Open Finance: não recomendado (sem opção gratuita viável para pessoa física, sem estudo formal)

## Decisões
- **Sem backend.** O navegador fala direto com a Sheets API usando o token do titular. Custo zero, sem segredos.
  A troca: não há agendamento no servidor (push) nem trava distribuída. Para um único titular, a serialização
  é a fila local mais o upsert por id, com checagem de versão.
- **Escopo `drive.file`.** O app só enxerga as planilhas que criou. Vincular uma planilha arbitrária exigiria o Google Picker (não incluído).
- **Planilha = fonte da verdade.** O pull substitui o cache local, mas o que ainda está na fila local prevalece.
- **Compra no cartão** = um `groupId` com N parcelas. A compra no dia do fechamento vai para a fatura seguinte; dá para ajustar a fatura da 1ª parcela.
- **Resíduo de centavos** vai para as primeiras parcelas (R$ 100 em 3x = 33,34 + 33,33 + 33,33).
- **Caixa**: o pagamento de fatura é rateado pelas categorias da fatura pelo método do maior resto (empate por id).
- **Disponível para gastar** = saldo − reservas − contas a pagar no mês − faturas em aberto até o ciclo atual.
  Recebimentos pendentes NÃO entram: aparecem à parte.
- **Recebimento de projeto**: o id deriva de uma chave gerada ao abrir o formulário, então confirmar duas vezes não duplica.

## Importação: como funciona
- Tudo é lido no navegador (pdf.js). Arquivo e senha nunca saem do aparelho.
- Formatos validados com arquivos reais do titular: fatura Nubank (PDF, fechada), fatura Nubank (CSV, aberta), fatura BB Ourocard (PDF).
  Os arquivos reais NÃO estão no repositório; os testes usam dados sintéticos no mesmo formato.
- Resultado da validação real: Nubank dez/2026 soma lida = R$ 1.208,12 (igual ao total de compras declarado);
  BB dez/2026 = R$ 185,97 (igual ao resumo); CSV de jan reconheceu as 9 parcelas que continuam e ajustou a 2/2
  que veio 1 centavo diferente; reimportar o PDF não criou nada.
- IDs determinísticos: compra = hash(destino, data, valor, estabelecimento, ocorrência); parcela = hash(cartão,
  estabelecimento, n, mês da 1ª parcela, valor arredondado) + número da parcela.
- Pagamentos de fatura vêm desmarcados (podem já ter sido registrados e mexem no saldo da conta).
- Nubank data as parcelas k>1 pelo início do ciclo, não pela compra: nesses casos a data mostrada é a do ciclo.

## Testes (executados neste ambiente)
`npm test`: 63 testes, todos passando (vitest 5, Node 22).
- Importação: leitores (Nubank PDF/CSV, BB PDF, OFX), valores e datas brasileiros, conciliação, parcelas, antecipação, idempotência, regras de categoria (`tests/import.test.ts`)
- Migração de esquema e leitura de linhas antigas (`tests/sync.test.ts`)
- Critérios 1, 2, 3, 4, 7 e 8 da especificação: cobertos em `tests/core.test.ts`
- Critérios 5 e 6 (fila offline, reabrir, repetir após perda de resposta, outro aparelho): cobertos em `tests/sync.test.ts` com `fake-indexeddb` e um remoto em memória
- Ida e volta do esquema da planilha, inclusive texto que parece fórmula
- `npm run build` + `tsc --noEmit`: sem erros
- Visual (Playwright/Chromium, modo demonstração): Início, Transações, Contas, Freelances, Planejamento e Configurações em 390 px e 1280 px; tema escuro; fluxo de compra parcelada no formulário mobile. **Simulação em navegador, não aparelho real.**

## Não validado (depende do titular)
- Login Google e gravação numa planilha real (precisa do Client ID)
- Instalação da PWA em Android/iOS reais
- Leitores de tela reais (marcação ARIA feita, sem teste com NVDA/VoiceOver)
- Larguras de 360, 768 e 1440 px (só 390 e 1280 foram capturadas)

## Próximo passo
1. Titular: abrir o app publicado (a planilha migra sozinha para a v2, com backup no Drive) e importar uma fatura real.
2. Enviar exemplos de Itaú e Mercado Pago, e OFX/CSV de extrato de conta, para novos leitores.
3. Recorrências/assinaturas e central de notificações interna.

# Registo de implementação M1 — 08 Dezembro 2026

<small>Fecho estimado M1: **40%** — cálculo ponderado por critérios de aceitação, actualizado em 08-12-2026. Não representa percentagem de ficheiros escritos.</small>

## Painel de fecho M1

| Critério de aceitação | Peso | Progresso comprovado | Contribuição |
|---|---:|---:|---:|
| Aplicação compila e inicia em Android | 5% | 0% | 0,0% |
| Autenticação, sessão e criação de organização | 15% | 35% | 5,3% |
| Isolamento multi-tenant e RLS | 15% | 50% | 7,5% |
| Ledger equilibrado e histórico imutável | 15% | 45% | 6,8% |
| Subscrição validada no backend | 10% | 65% | 6,5% |
| Pagamentos com idempotência e estados | 15% | 30% | 4,5% |
| Persistência offline e sincronização | 10% | 25% | 2,5% |
| Segredos e configuração segura | 5% | 80% | 4,0% |
| Testes, documentação e evidência integrada | 10% | 25% | 2,5% |
| **Total** | **100%** |  | **39,6% ≈ 40%** |

A classificação parcial reflecte implementação existente mas ainda sem validação integrada. Só aumenta quando o critério tiver evidência de execução; documentação isolada não conta como funcionalidade concluída.

## Implementado
- Expo Router + React Native + TypeScript, Android-first, com exportação Web.
- Autenticação Supabase no ecrã inicial: login, registo, recuperação de palavra-passe, sessão persistente e logout.
- Onboarding inicial pós-login: listagem das organizações do utilizador e criação da primeira organização; o trigger da base de dados associa automaticamente o criador como proprietário.
- Modelo de identidade, organizações, memberships, RLS, ledger de dupla entrada, pagamentos e subscrições.
- Hardening de memberships, identidade do proprietário, integridade tenant de beneficiários e privilégios SQL.
- Índices de chaves estrangeiras identificadas.
- RPC `check_subscription_access` e Edge Function `subscription-access` (JWT obrigatório), com regras server-side para período activo, tolerância de cinco dias e acesso restrito a pagamentos/subscrição/suporte/essenciais.
- Verificação de privilégios SQL: anon não pode executar o gate; authenticated e service_role podem. 11/11 tabelas centrais com RLS activo.
- Contrato TypeScript de pagamentos, máquina de estados e adaptador M-Pesa simulado para C2B collection e B2C payout.
- Testes unitários para transições e simulador; workflow CI actualizado para os executar em cada push/PR.
- Fila SQLite local em `src/storage/offline-queue.ts`, com chave idempotente, estados pending/processing/synced/failed, tentativas, erros e recuperação de operações processing abandonadas.
- Contratos e limites offline documentados em `docs/OFFLINE_SYNC.md`.

## Estado confirmado no Supabase
Project ref: `felyxaphbospeubunieb`.
- 7 migrations registadas, incluindo `m1_subscription_access_gate`.
- Edge Function `subscription-access` activa, versão 2, com verificação JWT activada.
- 11 tabelas centrais com RLS activo.
- O gate foi aplicado e os privilégios foram verificados por catálogo SQL. A função ainda não foi exercitada com utilizadores reais e organizações de teste.

## Validação e limitações
- CI do commit `358b376` concluiu com sucesso: `npm install`, `npm run typecheck` e `npm run build:web`.
- O workflow foi agora reforçado com `npm test -- --runInBand`; a execução dessa nova etapa ainda está pendente e não é considerada aprovada até o GitHub Actions terminar.
- O `npm install` do CI reportou 40 vulnerabilidades transitivas (34 moderate e 6 high). É necessário gerar e analisar o relatório de auditoria antes de decidir actualizações; não executar `npm audit fix --force` sem revisão de compatibilidade.
- O preview Vercel READY conhecido é do commit `358b376`; não representa commits posteriores.
- Auth e onboarding de organização ainda precisam de validação end-to-end com variáveis Expo/Supabase configuradas e teste de criação com utilizador real.
- O gate de subscrição é um endpoint de avaliação. Cada operação backend protegida tem de o invocar ou aplicar a mesma regra; a UI isoladamente não constitui controlo de acesso.
- O adaptador M-Pesa é exclusivamente simulado: não chama a Vodacom e não movimenta dinheiro.
- Ainda não há callbacks reais, reconciliação, nem adaptador real C2B/B2C.
- A máquina de estados está no código, mas a persistência transaccional/idempotente remota e testes automatizados de integração ainda aguardam implementação.
- A fila SQLite está implementada como camada local, mas não existe ainda sincronizador de rede, integração com formulários operacionais ou resolução de conflitos.
- O teste SQL smoke multi-tenant foi executado anteriormente com rollback; a repetição com duas organizações de teste não foi concluída.
- Build Android, instalação em dispositivo e testes em dispositivo continuam pendentes.

## Segurança e operação
- Nunca colocar service-role, tokens ou credenciais M-Pesa no cliente.
- Não activar pagamentos reais antes de confirmar credenciais, endpoints C2B/B2C, limites, callbacks, reconciliação e autorização de produção.
- Não integrar na `main` nem publicar em produção sem validação e aprovação explícita do M1.

## Próximos blocos de fecho
1. Obter CI verde incluindo testes unitários.
2. Executar testes reais de isolamento com duas organizações e rever invariantes do ledger.
3. Completar o fluxo Auth → criação/listagem de organização → membership de proprietário.
4. Integrar o gate de subscrição em cada endpoint/RPC protegido.
5. Implementar persistência remota idempotente, callbacks e reconciliação em ambiente simulado.
6. Integrar a fila SQLite com comandos operacionais e construir sincronizador seguro.
7. Executar build Android e testes em dispositivo.

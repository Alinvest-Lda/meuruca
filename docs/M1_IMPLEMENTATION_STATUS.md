# Registo de implementação M1 — 08 Dezembro 2026

<small>Fecho estimado M1: **40%** — cálculo ponderado por critérios de aceitação. Mantido até validação dos últimos blocos.</small>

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

## Trabalho registado
- Expo Router + React Native + TypeScript, Android-first, com exportação Web.
- Autenticação Supabase: login, registo, recuperação de palavra-passe, sessão persistente e logout.
- Onboarding pós-login: listagem e criação de organizações; trigger de membership do proprietário.
- Modelo de identidade, organizações, memberships, RLS, ledger de dupla entrada, pagamentos e subscrições.
- Hardening de memberships, identidade do proprietário, integridade tenant de beneficiários e privilégios SQL.
- RPC `check_subscription_access` e Edge Function `subscription-access` com JWT obrigatório, período activo, tolerância de cinco dias e modo restrito.
- Verificação de privilégios: anon não executa o gate; authenticated e service_role podem. 11/11 tabelas centrais com RLS activo.
- Máquina de estados e simulador M-Pesa para C2B collection e B2C payout; sem chamadas reais à Vodacom.
- Testes unitários de transições e simulador.
- Fila SQLite local com idempotência, isolamento por organização nas consultas, estados, tentativas e recuperação de operações abandonadas.
- Reforço da fila: reutilização de chave idempotente com organização/tipo/payload diferente é rejeitada; claim e transições condicionais.
- Smoke SQL multi-tenant/ledger expandido para testar leitura entre duas organizações, referência cruzada de conta, bloqueio de posting pelo cliente, rejeição de lançamento desequilibrado e imutabilidade após posting. O teste é transaccional e termina em rollback.

## Estado confirmado no Supabase
Project ref: `felyxaphbospeubunieb`.
- 7 migrations registadas, incluindo `m1_subscription_access_gate`.
- Edge Function `subscription-access` activa, versão 2, com verificação JWT.
- 11 tabelas centrais com RLS activo.
- Gate aplicado e privilégios verificados por catálogo SQL; falta exercício end-to-end com utilizadores reais e organizações de teste.

## CI e validação
- Commit `358b376`: `npm install`, `npm run typecheck` e `npm run build:web` aprovados.
- Execução posterior `47930959317` falhou no typecheck: os tipos globais de Jest estavam ausentes e os ficheiros Deno de Supabase Edge Functions estavam a ser incluídos no TypeScript Expo.
- Correcção aplicada: adicionado `@types/jest`; tsconfig limitado a `app/` e `src/`, excluindo funções Deno e testes SQL. O workflow mantém a sequência typecheck → testes unitários → build Web.
- A execução que continha a correcção foi cancelada por novo push antes de completar `npm install`; não existe ainda CI verde no código mais recente. Não considerar os testes aprovados até execução concluída.
- O CI reportou 40 vulnerabilidades transitivas (34 moderate e 6 high). Analisar antes de actualizar dependências; não executar `npm audit fix --force` sem revisão de compatibilidade.
- O preview Vercel READY conhecido é do commit `358b376`, não representa os commits mais recentes.
- Auth/onboarding ainda precisam de validação end-to-end com variáveis configuradas e utilizador de teste.
- O gate tem de ser aplicado em cada operação backend protegida; a UI não é controlo de acesso.
- Pagamentos continuam simulados; faltam persistência remota idempotente, callbacks, reconciliação e adaptador C2B/B2C real.
- A fila SQLite ainda não tem sincronizador de rede, integração com formulários, backoff nem resolução de conflitos.
- O smoke SQL ampliado ainda não foi executado após as últimas alterações de teste.
- Build Android, instalação e testes em dispositivo continuam pendentes.

## Segurança e operação
- Nunca colocar service-role, tokens ou credenciais M-Pesa no cliente.
- Não activar pagamentos reais antes de confirmar credenciais, endpoints C2B/B2C, limites, callbacks, reconciliação e autorização de produção.
- Não integrar na `main` nem publicar em produção sem validação e aprovação explícita do M1.

## Próximos blocos de fecho
1. Obter CI verde no código mais recente, incluindo os testes.
2. Executar o smoke SQL numa base de desenvolvimento descartável e corrigir eventuais falhas.
3. Completar Auth → organização → membership com teste integrado.
4. Aplicar o gate de subscrição em cada endpoint/RPC protegido.
5. Implementar persistência remota idempotente e ciclo de vida de pagamentos simulado.
6. Integrar a fila SQLite com comandos operacionais e sincronizador seguro.
7. Executar build Android e testes em dispositivo.

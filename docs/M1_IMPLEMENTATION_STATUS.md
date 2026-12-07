# Registo de implementação M1 — 08 Dezembro 2026

## Implementado
- Expo Router + React Native + TypeScript, Android-first, com exportação Web.
- Autenticação Supabase no ecrã inicial: login, registo, recuperação de palavra-passe, sessão persistente e logout.
- Modelo de identidade, organizações, memberships, RLS, ledger de dupla entrada, pagamentos e subscrições.
- Hardening de memberships, identidade do proprietário, integridade tenant de beneficiários e privilégios SQL.
- Índices de chaves estrangeiras identificadas.
- RPC `check_subscription_access` e Edge Function `subscription-access` (JWT obrigatório), com regras server-side para período activo, tolerância de cinco dias e acesso restrito a pagamentos/subscrição/suporte/essenciais.
- Contrato TypeScript de pagamentos, máquina de estados e adaptador M-Pesa simulado para C2B collection e B2C payout.
- Contrato funcional documentado em `docs/PAYMENT_PROVIDER_CONTRACT.md`.

## Estado confirmado no Supabase
Project ref: `felyxaphbospeubunieb`.
- 7 migrations registadas, incluindo `m1_subscription_access_gate`.
- Edge Function `subscription-access` activa, versão 1, com verificação JWT activada.
- As 11 tabelas centrais permanecem com RLS activo, segundo a verificação de catálogo anterior.
- A função de acesso à subscrição foi aplicada no projecto; ainda não foi exercitada com utilizadores reais e organizações de teste.

## Validação e limitações
- CI anterior concluiu com sucesso `npm install`, `typecheck` e `build:web` no commit inicial da fundação.
- Os workflows mais recentes estavam em fila/em execução ou cancelados na última verificação; não declarar o estado actual do código como validado até um workflow completo passar.
- O preview READY conhecido é do commit anterior `358b376`; não representa ainda o código mais recente.
- Auth ainda precisa de validação end-to-end com variáveis Expo/Supabase configuradas.
- O gate de subscrição é um endpoint de avaliação; cada operação backend protegida tem de o invocar ou aplicar a mesma regra. A UI isoladamente não constitui controlo de acesso.
- O adaptador M-Pesa é exclusivamente simulado: não chama a Vodacom e não movimenta dinheiro.
- Ainda não há callbacks reais, reconciliação, nem adaptador real C2B/B2C.
- O teste SQL smoke multi-tenant foi executado anteriormente com rollback; a repetição nesta sessão não foi concluída.
- SQLite/offline, sincronização, build Android e testes em dispositivo continuam pendentes.

## Segurança e operação
- Nunca colocar service-role, tokens ou credenciais M-Pesa no cliente.
- Não activar pagamentos reais antes de confirmar credenciais, endpoints C2B/B2C, limites, callbacks, reconciliação e autorização de produção.
- Não integrar na `main` nem publicar em produção sem validação e aprovação explícita do M1.

## Próximos blocos de fecho
1. Corrigir e testar integração do Auth com organizações e memberships.
2. Integrar o gate de subscrição em cada endpoint/RPC protegido.
3. Completar a persistência idempotente da máquina de estados e os testes de transição.
4. Desenvolver adaptadores reais M-Pesa apenas após validação técnica e operacional.
5. Implementar SQLite, fila offline e sincronização segura.
6. Executar CI completo, testes de isolamento, testes de API e build Android.

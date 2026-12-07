# Registo de implementação M1 — 07 Dezembro 2026

## Implementado no repositório
- Estrutura inicial Expo Router + React Native + TypeScript.
- Exportação Web estática configurada para gerar a pasta `dist`.
- Dependências base de React DOM e React Native Web para preview Web.
- GitHub Actions para instalação, typecheck e exportação Web em branches de trabalho e pull requests.
- Projecto Vercel `meuruca` ligado a `Alinvest-Lda/meuruca`; produção associada a `main`, previews habilitados.
- Modelo Supabase de identidade, organizações, memberships, RLS, ledger por âmbito, lançamentos de dupla entrada, beneficiários, transacções e subscrições.
- Hardening adicional do trigger de imutabilidade, políticas de memberships e beneficiários, funções de autorização no schema privado e operação de posting reservada ao backend.
- Teste SQL reproduzível para isolamento entre duas organizações e posting de ledger: `supabase/tests/m1_tenant_ledger_smoke.sql`.

## Validação efectuada
- GitHub Actions: execução #10 concluída com sucesso — `npm install`, `npm run typecheck` e `npm run build:web`.
- GitHub Actions: execução #13 está em curso para os commits posteriores; não é ainda considerada concluída.
- Vercel: o primeiro preview da branch `feature/M1-foundation` chegou a `READY` no commit inicial. Os commits posteriores devem gerar novo preview e precisam de validação própria.
- Supabase `meuruca`: migrations aplicadas e registadas:
  - `m1_identity_finance`
  - `m1_journal_guard_and_security_tuning`
  - `m1_private_journal_posting`
  - `m1_backend_private_schema_access`
- Supabase confirmou RLS activo nas 11 tabelas públicas criadas.
- Teste transaccional executado com dois utilizadores de teste: criação de organizações, memberships automáticos, inserção de lançamento equilibrado, posting com role de serviço e verificação de isolamento de leitura entre tenants. O teste terminou sem excepção e fez rollback; os registos de teste não ficaram persistidos.
- Após hardening, os advisors Supabase reportaram zero findings nos controlos de segurança e performance consultados.

## Ainda não validado / pendente
- Autenticação completa na app: ecrãs, login, recuperação de sessão e logout.
- Testes automatizados de permissões com utilizadores reais de teste via Auth e API/PostgREST; o smoke test SQL não substitui testes end-to-end.
- Testes adicionais de concorrência, reversões, idempotência e integridade de beneficiários.
- Serviço backend de subscrições e bloqueio de acesso validado em todas as operações protegidas.
- Adaptadores simulados M-Pesa C2B/B2C, callbacks e reconciliação.
- Persistência SQLite e fila offline.
- Build Android nativo e testes em dispositivo.
- Configuração de credenciais Supabase nos ambientes Vercel/Expo. Não foram configuradas credenciais M-Pesa e não existe movimentação de dinheiro real activa.

## Segurança e operação
- Não expor service-role nem credenciais M-Pesa no cliente.
- O posting do ledger é uma operação server-only, não chamada directamente pelo utilizador.
- Não aplicar dinheiro real nem activar pagamentos enquanto limites, callbacks, credenciais e autorização de produção não forem validados.
- Não integrar na `main` nem publicar em produção sem validação e aprovação explícita do milestone.

## Próximos critérios técnicos
1. Fechar Auth e fluxo de sessão com testes.
2. Implementar serviço de subscrição e autorização server-side.
3. Completar contratos de pagamento e adaptadores simulados C2B/B2C.
4. Completar SQLite/offline e sincronização idempotente.
5. Executar testes end-to-end e Android build.
6. Abrir PR de M1 apenas quando todos os critérios de fecho forem evidenciados.

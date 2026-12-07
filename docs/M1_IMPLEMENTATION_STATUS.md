# Registo de implementação M1 — 07 Dezembro 2026

## Implementado no repositório
- Estrutura Expo Router + React Native + TypeScript, Android-first.
- Exportação Web estática para preview e workflow GitHub Actions.
- Projecto Vercel `meuruca` ligado ao repositório; produção associada a `main`, previews habilitados.
- Ecrã inicial com autenticação Supabase: início de sessão, registo, recuperação de palavra-passe, persistência de sessão e logout.
- Armazenamento de sessão com SecureStore em Android/iOS e storage do browser em Web.
- Modelo Supabase de identidade, organizações, memberships, RLS, ledger de dupla entrada, beneficiários, transacções e subscrições.
- Hardening de memberships, protecção da identidade do proprietário, integridade tenant de beneficiários de pagamento e privilégios SQL explícitos.
- Teste SQL reproduzível para isolamento entre organizações e posting do ledger: `supabase/tests/m1_tenant_ledger_smoke.sql`.

## Validação efectuada
- GitHub Actions: execução #10 concluiu com sucesso os passos `npm install`, `npm run typecheck` e `npm run build:web` para o commit daquela execução.
- Execução CI #18 para as alterações recentes foi iniciada; na última consulta, `npm install` ainda estava em curso. Não declarar o novo ecrã Auth validado até o workflow terminar.
- Vercel: primeiro preview chegou a READY no commit inicial. Os commits recentes requerem preview próprio e validação da nova versão.
- Supabase `meuruca` (project ref `felyxaphbospeubunieb`): cinco migrations registadas, incluindo hardening de memberships e pagamentos.
- Verificação SQL de catálogo confirmou 11/11 tabelas esperadas com RLS activo e os três triggers de hardening presentes.
- Supabase Issues: verificações de segurança, performance e saúde concluídas; zero findings retornados com severidade warning ou superior na consulta.
- O teste smoke de isolamento e ledger foi executado anteriormente com dois tenants e rollback. A tentativa de o repetir por execução SQL automatizada nesta sessão foi bloqueada; não contar como nova execução.

## Ainda não validado / pendente
- Testes end-to-end de Auth via aplicação e confirmação de e-mail/recuperação.
- Configuração das variáveis públicas Supabase em ambientes Expo/Vercel; sem elas a aplicação mostra um aviso de configuração e não permite autenticação.
- Testes automatizados de permissões por API/PostgREST, escalada de privilégios e alterações de memberships.
- Testes de concorrência, reversões, idempotência e integridade de beneficiários.
- Serviço backend de subscrições e bloqueio server-side em todas as operações protegidas.
- Adaptadores simulados M-Pesa C2B/B2C, callbacks e reconciliação.
- Persistência SQLite, fila offline e sincronização.
- Build Android nativo e testes em dispositivo.

## Segurança e operação
- Não expor service-role nem credenciais M-Pesa no cliente.
- Não activar pagamentos reais antes de validar limites, callbacks, credenciais e autorização de produção.
- Não integrar na `main` nem publicar em produção sem validação e aprovação explícita do milestone.

## Próximos critérios técnicos
1. Validar o novo fluxo Auth com variáveis de ambiente e testes de sessão.
2. Implementar o serviço de subscrição e autorização server-side.
3. Completar contratos e adaptadores simulados C2B/B2C.
4. Completar SQLite/offline e sincronização idempotente.
5. Executar testes end-to-end e Android build.
6. Abrir PR de M1 apenas quando todos os critérios de fecho estiverem evidenciados.

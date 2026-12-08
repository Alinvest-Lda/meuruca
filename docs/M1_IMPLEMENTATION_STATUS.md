# Registo de implementação M1 — 08 Dezembro 2026

<small>Fecho estimado M1: **41%** — cálculo ponderado por critérios de aceitação. A evolução de pagamentos está implementada no repositório, mas ainda aguarda validação automatizada e aplicação controlada da migration.</small>

## Painel de fecho M1

| Critério de aceitação | Peso | Progresso comprovado | Contribuição |
|---|---:|---:|---:|
| Aplicação compila e inicia em Android | 5% | 0% | 0,0% |
| Autenticação, sessão e criação de organização | 15% | 35% | 5,3% |
| Isolamento multi-tenant e RLS | 15% | 50% | 7,5% |
| Ledger equilibrado e histórico imutável | 15% | 45% | 6,8% |
| Subscrição validada no backend | 10% | 65% | 6,5% |
| Pagamentos com idempotência e estados | 15% | 42% | 6,3% |
| Persistência offline e sincronização | 10% | 25% | 2,5% |
| Segredos e configuração segura | 5% | 80% | 4,0% |
| Testes, documentação e evidência integrada | 10% | 25% | 2,5% |
| **Total** | **100%** |  | **41,4% ≈ 41%** |

O subcritério de pagamentos evoluiu com a persistência remota idempotente, fingerprint SHA-256 do pedido, verificação do beneficiário na mesma organização e trilho de auditoria append-only. O total está arredondado a 41%; a migration ainda não foi aplicada e a validação automatizada continua pendente.

## Trabalho implementado
- Expo Router + React Native + TypeScript, Android-first, com exportação Web.
- Autenticação Supabase: login, registo, recuperação de palavra-passe, sessão persistente e logout.
- Onboarding pós-login: listagem e criação de organizações; trigger de membership do proprietário.
- Modelo de identidade, organizações, memberships, RLS, ledger de dupla entrada, pagamentos e subscrições.
- Migration `20261208000800_m1_subscription_auto_provisioning.sql`: provisionamento automático da subscrição na criação de organização, condicionado a um plano activo marcado como predefinido e a uma duração de trial configurada. Não define preço, limite de viaturas nem duração comercial por omissão; sem configuração, o onboarding termina sem subscrição e o gate mantém o acesso à aplicação fechado. Um plano com zero dias de trial cria subscrição suspensa, aguardando activação após pagamento.
- Migration `20261208000900_m1_subscription_provisioning_backfill.sql`: RPC `provision_missing_default_subscriptions` exclusiva de `service_role`, com lote limitado (1–500), que atribui o plano activo predefinido às organizações sem subscrição criadas antes da configuração comercial. Sem plano/trial configurado, não altera dados; não define preços nem limites.
- Migration `20261208001000_m1_payment_creator_membership_guard.sql`: trigger `guard_tenant_payment_creator` impede que operações `service_role` criem ou reatribuam pagamentos de uma organização sem actor identificado e membership activa. Transacções de plataforma sem organização ficam fora desta regra.
- Migration `20261208001100_m1_payment_ledger_reversal.sql`: o evento do provedor que confirma `reversed` acciona automaticamente o estorno contabilístico, se o pagamento já tiver lançamento. É criado um novo diário com débito/crédito invertidos, ligado ao diário original por `reverses_entry_id`; os lançamentos originais permanecem imutáveis. A tabela de ligações de estorno é append-only e a operação é idempotente. Se a reversão chegar antes do lançamento contabilístico, não é criado um estorno artificial.
- Migration `20261208001200_m1_subscription_gate_fail_closed.sql`: o gate deixa de interpretar períodos de subscrição sem início/fim ou com início futuro como acesso ilimitado. Esses casos passam para estado restrito, mantendo facturação, subscrição, suporte e operações essenciais disponíveis. Teste SQL `supabase/tests/m1_subscription_gate_fail_closed.sql` cobre subscrições `active`, `trial` e `grace_period` sem data de fim e período futuro; preparado para base descartável, ainda não executado.
- A migration mantém `private.post_journal_entry` como helper exclusivamente backend (`service_role`), sem reexpor a RPC pública removida no hardening anterior. O helper valida o equilíbrio e permite ao backend publicar diários tenant sem depender de `auth.uid()`; clientes autenticados não recebem permissão de execução.
- Teste transaccional `supabase/tests/m1_subscription_provisioning.sql`: valida ausência de subscrição sem plano predefinido, backfill de uma organização antiga, atribuição do plano com trial de sete dias e estado restrito quando o trial é zero. Usa fixtures temporárias e rollback; ainda não executado.
- Hardening de memberships, identidade do proprietário, integridade tenant de beneficiários e privilégios SQL.
- RPC `check_subscription_access` e Edge Function `subscription-access` com JWT obrigatório, período activo, tolerância de cinco dias e modo restrito.
- Verificação de privilégios: anon não executa o gate; authenticated e service_role podem. 11/11 tabelas centrais com RLS activo.
- Máquina de estados e simulador M-Pesa para C2B collection e B2C payout; sem chamadas reais à Vodacom.
- Migration de ciclo de vida dos pagamentos preparada em `20261208000100_m1_payment_lifecycle.sql`: resultados do provedor escritos apenas pelo backend confiável, campos de pedido imutáveis, transições de estado validadas, referências de provedor únicas e registos não elimináveis.
- Migration `20261208000200_m1_payment_idempotency_events.sql`: RPC `create_payment_request` exclusiva de `service_role`, fingerprint SHA-256 dos campos imutáveis, incluindo MSISDN no formato `258XXXXXXXXX`; repetição da mesma chave/conteúdo devolve a transacção existente e reutilização da chave com conteúdo diferente é rejeitada. Em B2C, o beneficiário tem de estar activo, pertencer à organização e ter o mesmo número de destino.
- Histórico append-only de criação, mudanças de estado e actualizações do resultado do provedor em `payment_transaction_events`; a função de criação apenas persiste o pedido em `created`, sem iniciar operação na Vodacom.
- Migration `20261208000300_m1_provider_events_reconciliation.sql`: RPC idempotente `apply_payment_provider_event`, deduplicação por identificador do evento, fingerprint do payload, validação de referência/valor/transacção e fila SQL de pagamentos pendentes/indeterminados para reconciliação backend.
- Edge Function `payment-provider-event`: receptor protegido por segredo próprio de gateway, sem expor a service role. É um endpoint de integração interna e ainda não um webhook directo da Vodacom; a autenticação e formato oficiais do provedor continuam por confirmar.
- Teste SQL `supabase/tests/m1_provider_events_reconciliation.sql`: replay, payload divergente, montante/referência incompatíveis, confirmação, histórico e rejeição de evento `pending` atrasado depois de `succeeded` (não reabre uma operação concluída). Preparado para base descartável, ainda não executado.
- Edge Function `payment-reconciliation-worker`: consulta uma API adaptadora interna HTTPS, valida o valor e as referências, aplica apenas mudanças de estado confirmadas e não repete cobranças/desembolsos. Exige tokens de worker/adaptador; não está operacional até existir adaptador real validado.
- Migration `20261208000400_m1_payment_ledger_posting.sql`: tabela de ligação pagamento-lançamento e helper interno `post_confirmed_payment_to_ledger` (não exposto no PostgREST), idempotente, limitado a pagamentos `succeeded`, contas activas da mesma organização, lançamento equilibrado e finalidade contabilística obrigatória. Uma repetição com finalidade diferente é rejeitada.
- Migration `20261208000600_m1_payment_account_mappings.sql`: mapeamento por organização e finalidade (viagens, entregas, aluguer, motorista, combustível, manutenção, seguros, licenças/impostos, portagens/estacionamento, comissão da plataforma, reembolsos e outras receitas/despesas). O trigger valida tenant, actividade e natureza das contas; owner/admin/finance gerem os mapeamentos. O RPC `post_confirmed_payment_by_purpose` selecciona o mapeamento aprovado e só lança pagamentos confirmados; a selecção arbitrária de contas não fica exposta ao `service_role` via PostgREST.
- Testes SQL `supabase/tests/m1_payment_ledger_posting.sql` e `supabase/tests/m1_payment_account_mapping.sql`: confirmação, dupla entrada, repetição, finalidade persistida, mapeamento em falta, prevenção de cruzamento entre organizações e, agora, estorno automático, diário compensatório equilibrado e repetição idempotente do estorno. Preparados para base descartável; ainda não executados.
- Migration `20261208000500_m1_subscription_gate_hardening.sql`: rejeita operação nula e organização nula/não autorizada no gate de subscrição. A execução por authenticated mantém-se intencional e protegida pela verificação de membership.
- Máquina de estados TypeScript alinhada com o caso de resposta ambígua no início do pedido: `indeterminate` é preservado para reconciliação e nunca deve originar repetição cega.
- Testes unitários para transições, estados terminais, MSISDN, montante e idempotência de entrada do simulador.
- Fila SQLite local com idempotência, consultas por organização, estados, tentativas e recuperação de operações abandonadas. Reutilização de chave com organização/tipo/payload diferente é rejeitada; claim e transições condicionais.
- Smoke SQL multi-tenant/ledger expandido para testar leitura entre duas organizações, referência cruzada de conta, bloqueio de posting pelo cliente, rejeição de lançamento desequilibrado e imutabilidade após posting. O teste é transaccional e termina em rollback.
- M2 — migration `20261208000700_m2_fleet_operations_foundation.sql`: registo multi-tenant de viaturas e motoristas, afectações exclusivas, actividades (viagens, entregas, aluguer, transporte privado e outras) e leituras de odómetro.
- M2 — `fleet_financial_attributions`: associação de receitas/despesas a viatura, motorista e actividade. Pagamentos electrónicos exigem estado `succeeded`, mesma organização, montante integral, direcção compatível e lançamento contabilístico com a mesma finalidade. Um pagamento só pode ser atribuído uma vez.
- M2 — segurança e auditoria: RLS por organização e verificação server-side da subscrição em todas as políticas de leitura/escrita da frota; motorista ligado a utilizador só consulta a sua própria ficha, afectações e actividades atribuídas; dados financeiros não podem ser apagados nem alterados, apenas anulados com motivo e actor registados.
- Teste SQL `supabase/tests/m2_fleet_operations.sql`: cenário de viagem C2B com lançamento no ledger e atribuição financeira à viatura/motorista/actividade; receita manual por transferência; rejeição de referências entre organizações e de montantes divergentes; membership driver activa; exclusividade de afectação; anulação auditada. Inclui agora reversão do pagamento depois da atribuição, confirmação do diário compensatório e preservação imutável da atribuição original. Preparado para base descartável; ainda não executado.
- M2 — camada TypeScript `src/modules/fleet`: tipos de domínio, validação de matrícula/ano/telefone/odómetro/finalidade, agregação de receitas e despesas confirmadas por viatura e período, e repositório tenant-scoped para viaturas, motoristas, afectações, actividades e atribuições financeiras.
- M2 — testes Jest `src/modules/fleet/domain.test.ts`: validação de viaturas e motoristas, cronologia/odómetro, origem e finalidade financeira, e cálculo do resultado por viatura excluindo registos anulados.
- M2 — interface móvel `app/fleet.tsx`: consulta/registo de viaturas e motoristas, afectação/encerramento de afectações, início/conclusão de actividades com odómetro opcional, registo de receitas/despesas manuais por finalidade/origem, movimentos recentes e navegação mensal com resultados por viatura e motorista. A interface depende da aplicação da migration M2 e ainda não foi validada em dispositivo.
- M2 — domínio financeiro: `summarizeVehicleFinancials` e `summarizeDriverFinancials` calculam receitas, despesas, resultado líquido e número de movimentos elegíveis dentro de um intervalo temporal. Para atribuições ligadas a pagamento electrónico, o repositório consulta também o estado actual da transacção; apenas pagamentos ainda `succeeded` entram nos totais. A leitura usa paginação estável por data e identificador, evitando truncar silenciosamente históricos superiores a 500 movimentos. A recolha das páginas foi isolada em `src/modules/fleet/pagination.ts`; testes Jest cobrem 1.237 registos em três páginas, fronteira exacta de 1.000 registos, intervalos sem lacunas e propagação de falhas de consulta (sem devolver histórico parcial). Um pagamento posteriormente `reversed` deixa de contar como receita/despesa confirmada, sem apagar nem alterar a atribuição original. A interface identifica o movimento como estornado pelo provedor. Testes Jest cobrem a exclusão de pagamentos revertidos nos totais por viatura e motorista.
- M2 — registo financeiro manual: suportadas origens dinheiro, transferência bancária e outro registo manual; exige viatura, finalidade compatível, montante positivo e descrição. O ecrã não permite fingir confirmação de M-Pesa nem criar um lançamento automático no ledger.
- M2 — hardening adicional: funções PL/pgSQL com delimitadores corrigidos; actividades planeadas/em curso exigem viatura activa e, quando indicado, motorista activo com afectação activa. Teste SQL inclui receita manual por transferência bancária.

## Estado confirmado no Supabase
Project ref: `felyxaphbospeubunieb`.
- 7 migrations registadas, incluindo `m1_subscription_access_gate`.
- Edge Function `subscription-access` activa, versão 2, com verificação JWT.
- 11 tabelas centrais com RLS activo.
- Gate aplicado e privilégios verificados por catálogo SQL; falta exercício end-to-end com utilizadores reais e organizações de teste.
- As migrations novas `20261208000100` a `20261208000800` (ciclo de vida, idempotência, eventos, posting contabilístico, hardening do gate, mapeamentos por finalidade, fundação operacional da frota e provisionamento configurável de subscrições) estão apenas no repositório; ainda não foram aplicadas ao banco. A extensão pgcrypto está instalada no schema `extensions` e os campos usados pelo trigger de ciclo de vida foram confirmados no catálogo da base actual. A validação funcional continua pendente.

## CI e validação
- O workflow `Meuruca CI` executa `npm install`, `npm run typecheck`, `npm test -- --runInBand` e `npm run build:web`.
- Execução `47943426740`, commit `f619ce54`: `npm install`, typecheck, Jest e build Web concluídos com sucesso. Esta execução antecede o formulário financeiro manual e as últimas correcções SQL.
- Execução `47945066890`, commit `7c3d9e9c`: `npm install`, TypeScript, Jest e build Web concluídos com sucesso. Esta execução validou a interface de movimentos manuais, agregação por motorista e navegação mensal, mas antecede a integração RLS do gate e os últimos testes SQL.
- Execução `47947134089`: `npm install`, typecheck, Jest e build Web concluídos com sucesso no bloco de hardening anterior; esta execução antecede a migration de backfill e a actualização do teste de provisionamento.
- Execução `47948011235`: `npm install`, typecheck, Jest e build Web concluídos com sucesso, validando o bloco de backfill e hardening do actor de pagamento, mas antecede a migration de estorno contabilístico.
- Execução `47948608324`: CI do bloco de estorno contabilístico pendente no último levantamento; ainda não há validação automatizada do HEAD.
- O commit `f7c7f9c` (HEAD antes da actualização do plano de milestones) tem execução CI `47958130002` concluída com sucesso: `npm install`, typecheck, Jest e build Web. Os testes SQL continuam fora do workflow Node e não foram executados.
- O CI reportou 40 vulnerabilidades transitivas (34 moderate e 6 high) numa instalação anterior. Analisar a árvore de dependências antes de actualizar; não executar `npm audit fix --force` sem revisão de compatibilidade.
- O preview Vercel READY conhecido é do commit `358b376`, não representa os commits mais recentes.
- Auth/onboarding ainda precisam de validação end-to-end com variáveis configuradas e utilizador de teste.
- O gate de subscrição está integrado nas políticas RLS da frota. Os RPCs e Edge Functions que operem com service_role continuam obrigados a verificar o acesso do utilizador/organização; service_role ignora RLS.
- Consulta SQL somente de leitura ao projecto Supabase ligado: 0 organizações, 0 planos e 0 subscrições. Não foram aplicadas migrations nem alterados dados. A integração RLS nega o acesso à frota quando não existe subscrição. O mecanismo de provisionamento automático está agora preparado no repositório, mas só cria subscrição depois de a ALINVEST configurar um plano activo predefinido, preço, limite de viaturas e trial_days; estes termos comerciais continuam por decidir.
- Pagamentos continuam simulados; as migrations e testes SQL aguardam ambiente de desenvolvimento descartável. O receptor de eventos não é webhook directo da Vodacom. O worker depende de adaptador interno HTTPS ainda não configurado e validado.
- A fila SQLite ainda não tem sincronizador de rede, integração com formulários, backoff nem resolução de conflitos.
- Build Android, instalação e testes em dispositivo continuam pendentes.

## Segurança e operação
- Nunca colocar service-role, tokens ou credenciais M-Pesa no cliente.
- Não activar pagamentos reais antes de confirmar credenciais, endpoints C2B/B2C, limites, callbacks, reconciliação e autorização de produção.
- A integração na `main` pode ocorrer por blocos com CI verde e revisão; a publicação em produção continua condicionada à configuração do ambiente e aos critérios de release. O M1 passa a ser o marco FINAL de validação integrada, não um bloqueio para todo o desenvolvimento anterior.

## Pendências para os milestones seguintes e fecho final
1. Obter CI verde no código mais recente, incluindo os testes.
2. Aplicar a migration de pagamentos numa base de desenvolvimento e validar transições permitidas/proibidas.
3. Executar o smoke SQL numa base descartável e corrigir eventuais falhas.
4. Completar Auth → organização → membership com teste integrado.
5. Aplicar o gate de subscrição em cada endpoint/RPC protegido.
6. Aplicar as migrations de pagamentos numa base descartável e executar os smoke SQL, corrigindo falhas.
7. Validar o fluxo completo de estorno do pagamento e do ledger numa base descartável, incluindo eventos duplicados e reversão anterior ao lançamento.
8. Configurar e validar o adaptador interno de consulta M-Pesa; executar o worker sem reenvio automático.
9. Validar em base descartável as migrations `20261208000100` a `20261208001100` e executar todos os smoke SQL financeiros e operacionais.
10. Configurar e aprovar o plano de contas por organização antes de activar lançamento automático por finalidade.
11. Configurar o plano inicial (preço, limite de viaturas, duração de trial e estado predefinido) e validar o provisionamento automático e o backfill controlado de subscrições.
12. Garantir que cada RPC/Edge Function com service_role verifica o gate usando o contexto autenticado do utilizador.
13. Completar relatórios por actividade e exportação, anexos/comprovativos e edição auditada de movimentos.
14. Integrar a fila SQLite com comandos operacionais e sincronizador seguro; executar build Android e testes em dispositivo.

# M2 — Estado de implementação

**Branch:** `feature/M2-operations`  
**Base:** `main` em `f1821cc161ec8299b7e3a95a199789310788c9d2`  
**Último commit revisto:** `b439f4cad124b374b6d77a1f816631d9a7b6390c`  
**Estado:** em desenvolvimento; não integrado na main.

## Objectivo
Concluir a operação diária de viaturas e motoristas: cadastro, afectações, actividades, ocorrências, manutenção, custos e receitas, histórico e relatórios.

## Critérios ponderados de fecho

| Critério | Peso | Progresso actual | Contributo |
|---|---:|---:|---:|
| Cadastro e ciclo de vida de viaturas/motoristas | 15% | 95% | 14,3% |
| Afectações e histórico | 15% | 65% | 9,8% |
| Actividades operacionais | 20% | 60% | 12,0% |
| Manutenção, combustível e incidentes | 15% | 45% | 6,8% |
| Receitas e despesas operacionais | 15% | 35% | 5,3% |
| Relatórios operacionais | 10% | 30% | 3,0% |
| RLS, testes integrados e evidências M2 | 10% | 10% | 1,0% |
| **Total** | **100%** |  | **52,2%** |

A percentagem representa a cobertura dos critérios acima, não a conclusão do milestone. Só aumenta após implementação e validação verificável.

## Já disponível na base integrada
- Registo de viaturas e motoristas.
- Afectação exclusiva de um motorista activo por viatura e de uma viatura activa por motorista.
- Registo e conclusão de viagens, entregas, aluguer e transporte privado.
- Leituras de odómetro e validação cronológica.
- Registo de receitas e despesas manuais por viatura, motorista e actividade.
- Resumos financeiros por período e exclusão de movimentos anulados ou pagamentos estornados.
- RLS por organização, papéis e estado de subscrição.
- Teste SQL de smoke M2 preparado, mas ainda não executado.

## Intervenção M2 em curso
1. Removido o limite silencioso de 100 registos nas consultas de viaturas, motoristas, actividades e afectações: todas usam paginação por intervalos, com ordenação estável.
2. A consulta de afectações passou a suportar o histórico completo.
3. A interface permite alternar entre afectações activas e histórico, mostrando as datas de início e encerramento.
4. Actividades operacionais: criação como planeada ou em curso, início de actividade planeada, conclusão e cancelamento com motivo obrigatório guardado nas observações; registo e consulta de origem, destino, referência externa e notas.
5. CI do bloco de actividades: TypeScript, Jest e build Web aprovados no commit `d00be4075ecc24c66ffcf47108a11693c0e61b77`.
6. Manutenção e combustível: ordens preventivas/correctivas, ciclo de estados, fornecedor, custos, odómetro e próxima revisão; abastecimentos com quantidade, preço unitário, total calculado, posto, referência, depósito cheio e cálculo de km por litro entre dois abastecimentos completos. Registos de combustível imutáveis e odómetro monotónico validado no servidor.
7. Incidentes: registo por viatura e motorista, tipo, gravidade, data/hora, localização, descrição, envolvidos e referência de evidência; ciclo reportada → investigação → resolvida → encerrada, com notas obrigatórias de resolução e controlo de transições na base de dados.
8. Corrigida a delimitação SQL das funções da migration de manutenção/combustível antes da validação; migration de incidentes criada separadamente.
9. Ciclo de vida de viaturas e motoristas: edição de dados, activação/inactivação/suspensão e histórico automático de criação, alteração de perfil e mudança de estado. A base de dados impede a inactivação de viatura ou a suspensão/inactivação de motorista enquanto existir afectação activa.
10. Fecho operacional diário: snapshots persistidos por organização/data, trilho append-only de eventos, fecho e reabertura por RPC com validação de papel e motivo obrigatório; a interface apresenta resumo do dia e histórico.
11. Correcção de abastecimentos: correcções append-only por snapshot, anulação/reintegração auditável, vista de valores efectivos sem duplicação e exclusão de registos anulados dos indicadores. A validação cronológica e a referência de recibo usam os valores corrigidos.
12. Autenticação alternativa por telemóvel: registo e entrada com OTP SMS, normalização E.164 (incluindo números moçambicanos), associação/verificação de telefone em contas existentes sem duplicar o utilizador, helper com testes unitários e sincronização do telefone para o perfil.

## Evidência de CI (10/12/2026)
- Commit `8b4302c`: workflows push #472 e PR #3 (#473) concluídos com sucesso; `npm install`, `npm run typecheck`, `npm test -- --runInBand` e `npm run build:web` aprovados.
- Commit `b439f4c`: workflow push #482 em execução na última consulta; instalação, TypeScript e Jest concluídos com sucesso, enquanto `npm run build:web` permanecia em execução. A aprovação global ainda não está confirmada.
- Estes workflows validam TypeScript, testes Jest e build Web; não executam os smoke tests SQL nem validam entrega real de SMS.

## Revisão das migrations M1 pendentes
- Foi identificada uma divergência entre `create_payment_request` (migration `002`), que aceitava `p_created_by = NULL`, e o trigger `tenant_payment_creator_guard` (migration `010`), que exige um membro activo em todos os pagamentos de organização. A migration `002` foi corrigida para exigir o criador activo; o teste `m1_payment_idempotency.sql` já contém o cenário de regressão para criador ausente.
- Na migration `006`, a inserção de mapeamentos passa a fixar `created_by`/`updated_by` a `auth.uid()` quando a chamada é de um utilizador autenticado; a publicação contabilística bloqueia o mapeamento com `FOR SHARE` durante o lançamento, evitando alteração concorrente das contas seleccionadas.
- Revisão estática das 11 migrations M1 pendentes (`001`–`006` e `008`–`012`) concluída: cadeia de pagamentos, eventos idempotentes do provedor, lançamento contabilístico, mapeamentos por finalidade, provisionamento/gate de subscrição, atribuição do criador e estorno compensatório foram lidos e relacionados com as dependências de M2.
- A revisão confirmou que `004` restringe a publicação contabilística directa e deixa a chamada exposta através do RPC de finalidade da migration `006`; `011` cria estorno compensatório sem alterar o diário original; `012` fecha o acesso à aplicação quando o período de subscrição é inválido, mantendo billing/subscription/support/essential disponíveis.
- A ausência da versão `007` é uma lacuna numérica, não um ficheiro M1 pendente: a sequência existente salta de `006` para `008` e não deve ser preenchida artificialmente.
- Não foi detectada outra incompatibilidade estática que justifique alterar as migrations nesta passagem. Isto não equivale a validação de execução: constraints, triggers, grants, RLS, funções SECURITY DEFINER e ordem efectiva ainda precisam de execução em PostgreSQL descartável.
- Os testes SQL M1 disponíveis (`m1_payment_account_mapping.sql`, `m1_payment_idempotency.sql`, `m1_payment_ledger_posting.sql`, `m1_provider_events_reconciliation.sql`, `m1_subscription_gate.sql`, `m1_subscription_gate_fail_closed.sql`, `m1_subscription_provisioning.sql` e `m1_tenant_ledger_smoke.sql`) foram inventariados; ainda não foram executados.

## Revisão estática das migrations M2 013–019

- `013`: fundação das entidades de frota, validação de referências entre organização/viatura/motorista, transições de afectações/actividades, RLS e gate de acesso à aplicação.
- `014` e `018`: ordens de manutenção e abastecimentos; a segunda migration substitui o validador cronológico e expõe uma vista `security_invoker` para aplicar as políticas das tabelas base. As correcções são append-only e passam por RPC autenticada com verificação de papel.
- `015`: incidentes com referências do mesmo tenant, transições controladas e notas de resolução obrigatórias.
- `016`: histórico append-only de criação/edição/estado de viaturas e motoristas, com bloqueio de inactivação quando existe afectação activa.
- `017`: fecho/reabertura por RPC, autorização por papel, snapshots e eventos de auditoria; DML directo das tabelas de fecho é revogado para os papéis de aplicação.
- `019`: sincronização do telefone Auth para `profiles` em INSERT e UPDATE OF phone, preservando o nome já existente quando não há novo nome de metadata.
- Esta é uma revisão estática de código e permissões declaradas; não confirma a execução das migrations, a compatibilidade real do catálogo PostgreSQL, os resultados de RLS nem a entrega SMS. Todos estes pontos permanecem gates de validação.

## Pendências prioritárias
1. Manutenção e combustível: validar as migrations, executar testes RLS e integrar custos operacionais nos relatórios sem duplicação no ledger.
2. Correcções de combustível e fechos diários: validar migrations, RPCs, imutabilidade, ordenação concorrente e RLS em base descartável.
3. Autenticação por telemóvel: activar Phone provider e fornecedor SMS no Supabase principal, configurar modelo OTP e testar entrega, reenvio, confirmação, recuperação de sessão e limites de envio.
4. Incidentes: validar migration, transições, isolamento por organização e política RLS; anexos binários ainda dependem de configuração de Storage e política própria (por agora existe referência textual de evidência).
5. Ciclo de vida de viaturas e motoristas: validar migration, RLS do histórico e smoke SQL; acrescentar gestão de documentos e alertas de validade da carta.
6. Actividades: calendário com data/hora programada, validação de odómetro sequencial e regras adicionais de alteração após início.
7. Fecho operacional diário: validar RLS/RPC em ambiente isolado, impressão/exportação e refinar regras de divergência.
8. Testes RLS por papel e organização, execução dos smoke SQL em ambiente descartável e testes integrados.
9. Confirmar a aplicação das migrations M2 apenas em ambiente de desenvolvimento; não aplicar em produção nesta fase.

## Sequência de migrations e dependências
- Corrigida a colisão de versões entre ficheiros M1 e M2: as migrations M2 têm agora versões únicas e sequenciais `20261208001300` a `20261208001900`.
- `013`: fundação operacional da frota e atribuição financeira; `014`: manutenção e combustível; `015`: incidentes; `016`: ciclo de vida de viaturas/motoristas; `017`: fechos diários persistidos e trilho de auditoria; `018`: correcções auditáveis de abastecimentos; `019`: sincronização do telefone de autenticação no perfil.
- A migration `017` mantém snapshots imutáveis enquanto fechados e permite reabertura apenas por RPC autorizada, com motivo e evento de auditoria.
- A base Supabase principal `felyxaphbospeubunieb` está activa e mantém exactamente 7 migrations registadas, de `20261207213700` a `20261207220030`; nenhuma migration M2 foi aplicada. As 7 versões/nome correspondem aos ficheiros M1 iniciais do repositório. A versão aplicada mais recente continua a ser `20261207220030`.
- Existem **11 migrations M1 adicionais pendentes** no repositório (`20261208000100` a `20261208000600` e `20261208000800` a `20261208001200`); nenhuma consta no histórico do Supabase principal. A revisão estática foi concluída, mas a execução/validação integrada continua pendente. A cadeia M2 `013`–`019` depende destas actualizações M1 (incluindo o gate de subscrição e os componentes financeiros). Não aplicar directamente `013`–`019` sobre o estado actual da base principal.
- O teste SQL de fecho diário foi ajustado para preparar uma subscrição activa de teste e usar a data corrente de `Africa/Maputo`, porque o controlo de subscrição M1 bloqueia operações da aplicação sem período válido.
- A função `private.has_fleet_app_access` foi endurecida: verifica primeiro a membership activa e devolve `false` para organizações alheias, sem invocar o gate de subscrição para um utilizador não membro. Isto evita que consultas globais de listas falhem com excepção de autorização ao encontrar linhas de outra organização.
- O smoke test de frota passou a usar um segundo proprietário numa organização distinta e verifica que uma consulta sem filtro de organização só devolve as viaturas do tenant autenticado.
- O smoke test de frota também verifica o âmbito do motorista: apenas a viatura, o perfil e a afectação próprios ficam visíveis; dados financeiros permanecem ocultos e operações de gestão são recusadas.
- O smoke test de fecho diário verifica que um perfil `driver` não consegue consultar fechos nem executar o RPC de fecho.
- Nenhuma migration foi aplicada à base principal. O frontend não deve ser considerado operacional contra as novas tabelas até a cadeia completa ser validada e aplicada.
## Regras
- Não iniciar cobranças ou desembolsos reais no âmbito M2.
- Não substituir lançamentos contabilísticos por simples registos operacionais.
- Nunca eliminar movimentos financeiros; usar anulação auditável ou estorno conforme a origem.
- Não permitir que o cliente escolha livremente o papel de acesso.
- Deploy apenas em marcos; PR para integração; produção após critérios e aprovação.


### Testes adicionais M2

- `supabase/tests/m2_fuel_corrections.sql`: valida a RPC de correcção com utilizador owner, cronologia do odómetro, duplicação de recibos, imutabilidade e anulação.
- `supabase/tests/m2_phone_auth_profile_sync.sql`: valida a criação e actualização do telefone no perfil a partir de `auth.users`.
- Estes testes SQL são destinados a uma base descartável e ainda precisam de execução real; não são executados pelo CI de TypeScript/Jest/Web.

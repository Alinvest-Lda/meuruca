# M2 — Estado de implementação

**Branch:** `feature/M2-operations`  
**Base:** `main` em `f1821cc161ec8299b7e3a95a199789310788c9d2`  
**Último commit de referência:** consultar o histórico Git para o SHA mais recente  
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

## Pendências prioritárias
1. Manutenção e combustível: validar as migrations, executar testes RLS e integrar custos operacionais nos relatórios sem duplicação no ledger.
2. Incidentes: validar migration, transições, isolamento por organização e política RLS; anexos binários ainda dependem de configuração de Storage e política própria (por agora existe referência textual de evidência).
3. Ciclo de vida de viaturas e motoristas: validar migration, RLS do histórico e smoke SQL; acrescentar gestão de documentos e alertas de validade da carta.
4. Actividades: calendário com data/hora programada, validação de odómetro sequencial e regras adicionais de alteração após início.
5. Fecho operacional diário: delimitação mensal alinhada com o calendário de Moçambique (UTC+02:00) e validação de datas reais; primeira estrutura de fechos persistidos por organização/data, snapshots JSON imutáveis enquanto fechados, reabertura restrita a owner/admin/manager via RPC com motivo obrigatório e trilho de eventos. Interface integrada: confirmação do fecho, estado do dia, histórico de snapshots e eventos de auditoria; pendentes: validar RLS e RPC em ambiente isolado, impressão/exportação e refinar regras de divergência.
6. Testes RLS por papel e organização, execução dos smoke SQL em ambiente descartável e testes integrados.
7. Confirmar a aplicação das migrations M2 apenas em ambiente de desenvolvimento; não aplicar em produção nesta fase.

## Sequência de migrations e dependências
- Corrigida a colisão de versões entre ficheiros M1 e M2: as cinco migrations M2 têm agora versões únicas e sequenciais `20261208001300` a `20261208001700`.
- `013`: fundação operacional da frota e atribuição financeira; `014`: manutenção e combustível; `015`: incidentes; `016`: ciclo de vida de viaturas/motoristas; `017`: fechos diários persistidos e trilho de auditoria.
- A migration `017` mantém snapshots imutáveis enquanto fechados e permite reabertura apenas por RPC autorizada, com motivo e evento de auditoria.
- A base Supabase principal `felyxaphbospeubunieb` continua sem migrations M2 aplicadas. A comparação entre os 7 registos aplicados e os ficheiros do repositório confirmou correspondência exacta de versão e nome para todos os 7 migrations já aplicados; foram corrigidos os nomes de ficheiro da fundação M1, hardening de memberships e índices de chaves estrangeiras para corresponder ao histórico remoto. A versão aplicada mais recente continua a ser `20261207220030`.
- Existem migrations M1 adicionais no repositório (`20261208000100` a `20261208000600` e `20261208000800` a `20261208001200`) que ainda não constam no histórico do Supabase principal. Devem ser revistas e aplicadas na ordem correcta antes das migrations M2 `013` a `017`.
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

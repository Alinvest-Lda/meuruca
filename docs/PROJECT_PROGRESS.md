# Estado global do projecto Meuruca

**Actualizado:** 12 de Dezembro de 2026  
**Branch de desenvolvimento:** `feature/M2-operations`  
**Commit mais recente nesta actualização:** `4c6e25a48a9b6155753f3add82ad8f621b1fd41e`  
**Política:** sem integração na `main` e sem publicação, conforme orientação actual.

## Progresso global

**40% de execução ponderada.** O total considera os três milestones de entrega funcional, para evitar contar duas vezes a mesma implementação: M2 (40% do esforço funcional), M3 (35%) e M4 (25%). M1 é o marco final de validação integrada e é apresentado separadamente, não somado de novo ao total.

| Milestone | Peso no total funcional | Progresso estimado | Contributo |
|---|---:|---:|---:|
| M2 — Operações e gestão da frota | 40% | 72% | 28,8% |
| M3 — Gestão financeira, contratos e pagamentos | 35% | 22% | 7,7% |
| M4 — Sincronização, automação e inteligência | 25% | 12% | 3,0% |
| **Total funcional** | **100%** |  | **39,5% ≈ 40%** |
| M1 — Fecho integrado (marco final, não aditivo) | — | **45%** | Validação transversal |

As percentagens são estimativas ponderadas por critérios de aceitação e evidência disponível. Código implementado sem execução/teste real recebe progresso parcial, não 100%.

## M2 — 72%

| Critério | Peso | Progresso do critério | Contributo |
|---|---:|---:|---:|
| Cadastro e ciclo de vida de viaturas/motoristas | 15% | 95% | 14,3% |
| Afectações e histórico | 15% | 90% | 13,5% |
| Actividades operacionais | 20% | 85% | 17,0% |
| Manutenção, combustível e incidentes | 15% | 75% | 11,3% |
| Receitas e despesas operacionais | 15% | 55% | 8,3% |
| Relatórios operacionais | 10% | 55% | 5,5% |
| RLS, testes integrados e evidências M2 | 10% | 20% | 2,0% |
| **Total** | **100%** |  | **71,9% ≈ 72%** |

Implementado no ramo: gestão e histórico de viaturas/motoristas/afectações; actividades planeadas e em curso; manutenção; abastecimentos e correcções auditáveis; incidentes; fechos diários; autenticação por telefone no cliente; painel integrado de saúde da frota e custos operacionais. Ainda faltam validação SQL/RLS em base descartável, teste real de SMS, anexos binários, calendário operacional mais completo, relatórios exportáveis e validação em dispositivos Android.

## M3 — 22%

Existe fundação de ledger de dupla entrada, contas e mapeamentos por finalidade, modelo de pagamentos com idempotência, eventos do provedor, reconciliação, estornos compensatórios e gate de subscrição. O módulo financeiro da frota já associa receitas/despesas a viatura, motorista e actividade. O progresso permanece limitado porque faltam experiência financeira completa na app, contratos/reservas/comprovativos/recibos, fluxos completos de remunerações e fornecedores, adaptador real M-Pesa validado e testes integrados executados. Não há autorização para activar cobranças ou desembolsos reais.

## M4 — 12%

Existe uma fila local SQLite com idempotência, isolamento por organização, aquisição condicional, estados, recuperação de operações abandonadas e contagem da fila. Ainda não existe sincronizador de rede completo, resolução de conflitos, backoff, anexos/documentos, notificações/automação, relatórios avançados completos, monitorização operacional nem validação em dispositivos representativos.

## M1 — 45% (fecho integrado)

A fundação de identidade, organizações, memberships, RLS, ledger, pagamentos e subscrições está implementada e as migrations M1 foram reconciliadas com o histórico da base principal. O marco continua aberto porque falta validar de ponta a ponta a cadeia de migrations e os testes SQL/RLS em ambiente descartável, fechar os testes de integração, rever segurança/dependências, testar os fluxos em Android e obter evidência reproduzível de release. A validação final só pode ser considerada concluída depois de M2, M3 e M4 cumprirem os seus critérios.

## Validação técnica mais recente

- Commit `41b67fb`: TypeScript passou; Jest falhou num cenário de teste que marcava a manutenção como concluída e simultaneamente esperava o alerta de manutenção a vencer.
- Commit `6a035a6`: corrigiu o cenário de teste, separando manutenção planeada de manutenção concluída.
- Commit `ead57cf`: normalizou o cálculo de datas dos alertas para o fuso `Africa/Maputo`, evitando alertas incorrectos perto da meia-noite UTC.
- Commit `4c6e25a`: acrescentou teste de regressão para a fronteira de data local de Maputo.
- O workflow #526, iniciado para o commit `6a035a6`, estava em execução na última consulta. Ainda não há resultado de CI para o commit mais recente `4c6e25a`; portanto, a correcção e o teste novo aguardam confirmação automatizada.
- O workflow de base de dados em ambiente descartável ainda não tinha concluído a cadeia de migrations e os smoke/security tests na última consulta.

## Bloqueios que impedem o fecho

1. CI verde no commit actual: TypeScript, Jest e build Web.
2. Execução bem-sucedida da cadeia completa de migrations e testes SQL/RLS em base descartável.
3. Teste real de OTP SMS depois de configurar Phone provider e fornecedor SMS.
4. Completar os fluxos M2 e validar em Android.
5. Completar M3 e M4, com reconciliação e sincronização verificadas.
6. Revisão de segurança, dependências, configuração e checklist de release M1.

**Estado de release:** branch de trabalho apenas; PR #3 permanece Draft; `main` não foi alterada; não foi efectuado deploy nem aplicada qualquer migration nova à base principal nesta intervenção.

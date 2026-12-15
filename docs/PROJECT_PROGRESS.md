# Estado global do projecto Meuruca

**Actualizado:** 13 de Dezembro de 2026  
**Branch de desenvolvimento:** `feature/M2-operations`  
**Política:** sem integração na `main`, sem publicação e sem migrations na base principal, conforme orientação actual.

## Progresso global

**48% de execução funcional ponderada (estimativa revista após integração do receptor remoto e sincronização por utilizador).** O total considera apenas os milestones de entrega funcional: M2 (40%), M3 (35%) e M4 (25%). M1 é o marco final de validação integrada e é apresentado separadamente para evitar dupla contagem.

| Milestone | Peso no total funcional | Progresso estimado | Contributo |
|---|---:|---:|---:|
| M2 — Operações e gestão da frota | 40% | 75% | 30,0% |
| M3 — Gestão financeira, contratos e pagamentos | 35% | 22% | 7,7% |
| M4 — Sincronização, automação e inteligência | 25% | 40% | 10,0% |
| **Total funcional** | **100%** |  | **47,7% ≈ 48%** |
| M1 — Fecho integrado (marco final, não aditivo) | — | **52%** | Validação transversal |

As percentagens são estimativas baseadas em critérios de aceitação e evidência disponível. Código sem execução ou teste real recebe progresso parcial.

## M2 — 75%

Implementado no ramo:
- Gestão e histórico de viaturas, motoristas e afectações.
- Actividades planeadas/em curso, conclusão e cancelamento auditável.
- Ordens de manutenção, abastecimentos, correcções append-only e incidentes com transições controladas.
- Fechos diários persistidos, reabertura auditada e histórico.
- Autenticação alternativa por telefone/OTP no cliente e sincronização do telefone no perfil.
- Painel de saúde da frota, alertas operacionais e indicadores de custos directos.

A cadeia completa de migrations e os testes SQL/RLS passaram em base Supabase descartável. Os workflows #48948227302 (push) e #48948232456 (pull request) confirmaram também TypeScript, Jest e build Web. Permanecem: teste real de SMS, validação em dispositivos Android, calendário operacional mais completo, relatórios exportáveis e validação funcional ponta a ponta. A gestão documental com Storage privado, metadados imutáveis, isolamento por organização e validação de migrations/RLS passou na CI #49147509334.

## M3 — 22%

Existe fundação de ledger de dupla entrada, contas e mapeamentos por finalidade, pagamentos idempotentes, eventos do provedor, reconciliação, estornos compensatórios e gate de subscrição. O módulo de frota associa receitas e despesas a viatura, motorista e actividade.

Faltam a experiência financeira completa na app, contratos/reservas/comprovativos/recibos, fluxos completos de remunerações e fornecedores, adaptador M-Pesa real validado e testes integrados. Não há autorização para activar cobranças ou desembolsos reais.

## M4 — 40%

Existe fila SQLite local com idempotência, isolamento por organização e utilizador, aquisição condicional, transições de estado, recuperação de operações abandonadas e contagem por estado. O executor tem backoff exponencial, limite de tentativas e prioridade a novos registos. Rejeições definitivas do servidor (permissão, validação, conflito/idempotência e tipos inválidos) são isoladas para revisão manual e não entram em ciclos de retry. A contagem local separa rejeições permanentes de falhas temporárias e apresenta aviso próprio no ecrã de frota; falhas transitórias continuam sujeitas ao backoff. Os sete formulários de criação usam RPC idempotente com fallback local em falhas transitórias; a RPC valida membership, subscrição, propriedade dos registos referenciados e identidade do autor, e não permite replay de recibos por outro membro. Os workflows #48948227302 (push) e #48948232456 (pull request) confirmaram TypeScript, Jest, build Web, cadeia completa de migrations e testes SQL/smoke/security.

A gestão de anexos já tem uma fila binária local SQLite: cópia durável para a pasta privada da aplicação, isolamento por organização/utilizador, reenvio idempotente, recuperação ao reabrir o separador de documentos e backoff exponencial limitado a oito tentativas. A implementação foi adicionada, mas aguarda confirmação da CI #49623601300. Ainda faltam resolução de conflitos em remoção, notificações/automação, monitorização operacional, relatórios avançados e validação real em Android/Web.

## M1 — 52% (fecho integrado)

A fundação de identidade, organizações, memberships, RLS, ledger, pagamentos e subscrições está implementada. O workflow #48947188912 confirmou migrations completas e testes SQL/smoke/security em base descartável. O typecheck dessa execução detectou erros de assinatura nos novos testes, já corrigidos. A execução integral já foi confirmada pelos workflows #48948227302 e #48948232456: dependências, TypeScript, Jest, build Web, Supabase local descartável, cadeia completa de migrations e testes SQL/smoke/security.

Continuam pendentes teste real de OTP SMS, validação em Android, revisão final de segurança/dependências/configuração e checklist de release. A validação final só pode ser fechada depois de M2, M3 e M4 cumprirem os seus critérios.

## Últimas intervenções e evidência

- `ead57cf`: datas dos alertas calculadas no fuso `Africa/Maputo`.
- `4c6e25a`: teste de regressão para fronteira de data local de Maputo.
- `f1ac5c0`: transições da fila offline protegidas por organização.
- `c54473e`: documentação das transições da fila offline por organização.
- Workflows #48948227302 (push) e #48948232456 (pull request): quality e database concluídos com sucesso, incluindo typecheck, Jest, build Web, migrations completas e testes SQL/RLS.
- Commit `7623c75f`: correcção do fixture SQL de documentos; workflow #49147509334 passou quality e database, incluindo TypeScript, Jest, build Web, migrations e testes SQL/RLS.
- Commits `befb5e5` a `d73dfa3`: fila binária persistente de documentos, recuperação de uploads pendentes ao abrir a área documental, isolamento por organização/utilizador, limpeza do ficheiro local apenas após confirmação remota e backoff exponencial com limite de oito tentativas. CI #49623601300 em execução.
- Rejeições permanentes ficam isoladas e são contadas separadamente das falhas temporárias na interface da frota.
- Edição de viaturas e motoristas protegida por controlo optimista de concorrência (`updated_at`): uma gravação baseada numa versão antiga é recusada com instrução para actualizar e reaplicar, em vez de sobrescrever alterações de outro utilizador.
- Transições de ordens de manutenção e ocorrências também passaram a exigir a versão `updated_at` actualmente carregada. As actualizações condicionais impedem que dois operadores sobrescrevam estados ou resoluções; conflitos exigem actualizar a lista e confirmar novamente.
- Commit `f2edf898`: correcção dos valores iniciais da contagem da fila offline. Workflows #49084560173 (push) e #49084563246 (PR Draft) passaram TypeScript, Jest, build Web, migrations completas e testes SQL/smoke/security em Supabase descartável.
- `f182f9b`: validação de entradas da fila offline — IDs, limites, intervalos e motivos de falha.
- `16a5c9c`: testes unitários para entradas inválidas da fila offline.
- `0dba1c1` e `0b0c07f`: prioridade de operações novas e documentação da regra de escalonamento.
- `011b2a3`: isolamento da fila offline por utilizador e validação da sessão antes do envio.
- `61872a7`: verificação da autoria antes de devolver respostas idempotentes.
- `deb4d73` e `113b44a`: validação de pertença das viaturas/motoristas referenciados e teste de referência entre organizações.
- `ec6af4e` e `df0425f`: correcções de typecheck dos testes.
- O ramo permanece em `feature/M2-operations`; PR #3 continua Draft. A `main` não foi alterada e não foi efectuado deploy.

## Bloqueios prioritários

1. Completar resolução de conflitos em edição/remoção, sincronização de anexos e automações.
2. Validar a experiência de revisão manual das operações rejeitadas e a sua recuperação segura.
3. Fechar relatórios e validações funcionais de M2.
4. Completar os fluxos de contratos, comprovativos e gestão financeira de M3.
5. Testar OTP SMS com fornecedor configurado e executar testes em Android.
6. Fazer revisão final de segurança e checklist integrado M1.

## Regras de operação

- Não iniciar cobranças ou desembolsos reais sem validação e autorização explícita.
- Não substituir lançamentos contabilísticos por simples registos operacionais.
- Nunca eliminar movimentos financeiros; usar anulação auditável ou estorno conforme a origem.
- Não permitir que o cliente escolha livremente o papel de acesso.
- Não aplicar migrations à base Supabase principal, integrar na `main` ou publicar sem autorização expressa.

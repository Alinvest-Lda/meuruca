# Plano de milestones — Meuruca

## Regra de organização
O milestone **M1 é o milestone final de fecho**, não a primeira fase de construção. O desenvolvimento funcional decorre por domínios e os requisitos de fundação são implementados no momento em que cada domínio deles necessita. No M1 final, toda a fundação é revista e validada de ponta a ponta.

- Trabalhar em branches de milestone; não desenvolver directamente em `main`.
- Entregar blocos funcionais completos, evitando tarefas isoladas sem valor integrado.
- Cada milestone tem âmbito, entregáveis, critérios de aceitação e evidências.
- Deploy apenas em marcos aprovados; nunca por cada commit.
- Não aplicar migrations em produção como consequência automática de um deploy.
- Segredos nunca entram no repositório, app mobile ou logs.
- Percentagem de progresso só aumenta com entregáveis implementados e verificados.

## Sequência de execução

### M2 — Operações e gestão da frota
**Objectivo:** concluir os fluxos operacionais usados diariamente pelo proprietário e pelos motoristas.

Âmbito:
1. Cadastro e gestão de viaturas, motoristas, modalidades e afectações.
2. Viagens, entregas, aluguer, transporte privado e outras actividades.
3. Receitas, despesas, combustível, manutenção, ocorrências e fecho diário.
4. Associação de movimentos a viaturas, motoristas e actividades.
5. Histórico, validações, permissões e relatórios operacionais.

Critérios de saída:
- Fluxos operacionais completos em Android.
- Dados sempre isolados por organização e actor.
- Movimentos auditáveis e sem perda silenciosa de histórico.
- Testes de domínio, RLS e integração aprovados.

### M3 — Gestão financeira, contratos e pagamentos
**Objectivo:** fechar o ciclo financeiro da exploração e da plataforma.

Âmbito:
1. Ledger de dupla entrada, contas, categorias, centros de custo e atribuições.
2. Receitas, despesas, remunerações, fornecedores e reconciliação.
3. Contratos, reservas, comprovativos, recibos e relatórios PDF.
4. Cobranças C2B e desembolsos B2C através de adaptadores backend.
5. Idempotência, estados ambíguos, estornos, limites, autorizações e trilho de auditoria.
6. Subscrições, planos, facturação e regras de acesso.

Critérios de saída:
- Movimentos equilibrados, rastreáveis e imutáveis; correcções por lançamentos compensatórios.
- Nenhum pagamento duplicado por repetição técnica.
- Reconciliação de operações ambíguas sem reenvio cego.
- Integração real M-Pesa apenas após validação documental/técnica, credenciais, limites e autorização de produção.
- Testes SQL e de integração executados em ambiente descartável.

### M4 — Sincronização, automação e inteligência
**Objectivo:** tornar a operação resiliente, assistida e preparada para crescimento.

Âmbito:
1. Sincronizador SQLite ↔ backend com idempotência, backoff e resolução de conflitos.
2. Gestão de anexos e documentos, notificações e alertas.
3. Regras automáticas e tarefas agendadas.
4. Rentabilidade por viatura, motorista, actividade e período.
5. Relatórios avançados, monitorização, backups e recuperação.
6. Acessibilidade, desempenho e preparação da publicação Android.

Critérios de saída:
- Operação offline e sincronização confirmada pelo servidor.
- Sem duplicação ou perda de operações após falhas de rede.
- Notificações e automações auditáveis.
- Build Android e testes em dispositivos representativos.

### M1 — Fecho integrado da plataforma (FINAL)
**Objectivo:** confirmar que todos os domínios formam uma plataforma segura, coerente e pronta para publicação.

Âmbito de validação:
1. Identidade, autenticação, recuperação de sessão, organizações, memberships e papéis.
2. Isolamento multi-tenant e RLS em todas as tabelas e endpoints.
3. Ledger, pagamentos, reconciliação, estornos e separação entre fundos da plataforma e das organizações.
4. Subscrições, provisionamento, período de tolerância e acesso restrito.
5. Segurança de segredos, Edge Functions, permissões e configuração de ambientes.
6. Migrations ordenadas, aplicadas e verificadas em ambiente de validação.
7. Testes unitários, SQL, integração e ponta a ponta; evidência reproduzível.
8. Build Android, instalação, fluxos críticos e checklist de publicação.
9. Documentação operacional, recuperação, monitorização e aprovação de release.

Critérios de fecho:
- Todos os critérios dos milestones M2, M3 e M4 aprovados.
- CI verde no commit exacto de release.
- Testes SQL e de integração executados com evidência.
- Sem vulnerabilidades críticas/altas sem decisão documentada.
- Configuração de produção revista; credenciais e integrações reais validadas.
- Aprovação explícita antes de migrations ou activação de serviços de produção.

## Trabalho transversal de fundação
Autenticação, organizações, RLS, ledger, subscrições e segurança são implementados antecipadamente quando necessários para desbloquear os domínios M2/M3/M4. A classificação M1 identifica a validação final integrada destes componentes; não significa que o seu desenvolvimento fique adiado até ao último momento.

## Política de releases
1. Cada milestone é desenvolvido em branch própria e integrado por pull request.
2. CI e revisão do diff são obrigatórios antes da integração.
3. Deploy de preview para validação de marcos; produção apenas após critérios do marco e aprovação explícita.
4. Migrations de base de dados são uma operação separada, com backup, ambiente-alvo confirmado e validação.
5. Nenhuma publicação pode activar pagamentos reais sem autorização e configuração verificadas.

# Módulo financeiro — especificação M1

## Circuitos independentes
A. Finanças do proprietário: cobranças de clientes, receitas, despesas, remunerações e pagamentos operacionais.
B. Finanças da plataforma: mensalidades e subscrições Meuruca.
C. Integração M-Pesa: serviço técnico partilhado para C2B e B2C, sem misturar os ledgers A e B.

## Áreas funcionais
- Centro financeiro e posição por organização/veículo.
- Cobranças C2B e consulta de estado.
- Desembolsos B2C e gestão de beneficiários.
- Remunerações fixas, percentuais, por serviço e adiantamentos.
- Despesas, fornecedores e comprovativos.
- Ledger, reconciliação, auditoria e relatórios.
- Regras, limites, aprovações e excepções.

## Regras de execução
- Cobrança C2B: o motorista/proprietário inicia; cliente confirma no telemóvel; backend confirma antes de reconhecer receita.
- Pagamento B2C: backend valida beneficiário, autorização, limites, disponibilidade de fundos e política; execução automática apenas dentro das regras aprovadas.
- Operador backoffice acompanha estados e trata excepções; não executa manualmente cada operação no portal M-Pesa.
- Novo beneficiário, alteração de número, valor fora de limite e operações suspeitas exigem controlo adicional.
- Upload de comprovativo não equivale a pagamento confirmado.
- Reversões e estornos são movimentos compensatórios, nunca apagamento do histórico.

## M1 não activa dinheiro real
M1 implementa modelo de dados, contratos de serviço, estados, permissões, auditoria e testes com adaptadores simulados. Credenciais, endpoints finais, callbacks, limites, tarifas e autorização de produção serão configurados e validados antes da activação real.


## Classificação e lançamento por finalidade

O backend não deve inferir a natureza contabilística apenas porque uma operação é C2B (cobrança) ou B2C (desembolso). Cada pagamento tem de chegar ao ledger com uma finalidade operacional explícita e um mapeamento aprovado pela organização.

Finalidades previstas no M1:
- Receitas: viagens, entregas, aluguer de viatura e outras receitas.
- Desembolsos: pagamentos a motoristas, combustível, manutenção, seguros, licenças/impostos, portagens/estacionamento, comissões da plataforma, reembolsos a clientes e outras despesas.

A tabela `payment_account_mappings` guarda, por organização e finalidade, a conta de débito, a conta de crédito e a direcção permitida. A configuração exige contas activas da mesma organização. Receitas exigem débito numa conta de activo e crédito numa conta de rendimento; desembolsos exigem débito numa conta de gasto ou passivo e crédito numa conta de activo. Apenas owner/admin/finance podem gerir os mapeamentos.

O RPC `post_confirmed_payment_by_purpose` só aceita pagamentos `succeeded`, procura o mapeamento activo da organização e lança o diário equilibrado uma única vez. A finalidade fica registada no vínculo do lançamento e uma repetição com finalidade diferente é rejeitada. Não existe mapeamento automático universal: a organização tem de configurar e aprovar as contas antes de activar o lançamento.

A configuração contabilística da plataforma (subscrições Meuruca) continua separada do ledger das organizações e requer um fluxo próprio.


## Ligação à operação da frota (M2)

As tabelas `fleet_vehicles`, `fleet_drivers`, `fleet_vehicle_assignments` e `fleet_activities` formam o registo operacional por organização. A atribuição activa é exclusiva: uma viatura não pode ter dois motoristas activos e um motorista não pode estar afecto a duas viaturas em simultâneo. Uma actividade com motorista exige uma afectação activa à viatura.

As políticas RLS das cinco tabelas da frota consultam `private.has_fleet_app_access`, que delega no gate server-side `check_subscription_access(..., 'app')`. Assim, leitura e escrita pela sessão autenticada são bloqueadas quando a subscrição não permite a operação; o acesso a billing/subscription/support/essential continua separado. Chamadas internas com `service_role` ignoram RLS e têm de validar o utilizador/organização no próprio backend.

A tabela `fleet_financial_attributions` liga uma receita ou despesa à viatura, motorista e actividade correspondentes. Aceita registos manuais (dinheiro, transferência ou outro) e registos ligados a pagamento electrónico. Para um pagamento electrónico, o backend exige: pagamento `succeeded`, mesma organização, montante integral coincidente, direcção compatível e lançamento contabilístico confirmado com a mesma finalidade. Um pagamento não pode ser atribuído duas vezes.

Os registos financeiros não podem ser apagados nem ter os seus dados de origem alterados. Uma correcção é feita por anulação auditada, com actor, data e motivo; o movimento original permanece no histórico. Os totais por viatura, motorista e período devem excluir registos anulados.

Os registos manuais (dinheiro, transferência ou outro) servem para controlo operacional e não são automaticamente lançados no ledger contabilístico. O lançamento no ledger exige um fluxo contabilístico próprio e mapeamento aprovado; não se deve confundir uma despesa registada com um movimento já contabilizado.

O M2 inclui um ecrã móvel para consultar e registar viaturas e motoristas, afectar e encerrar afectações, iniciar e concluir actividades com leitura opcional do odómetro final, e registar receitas/despesas manuais por viatura, motorista e actividade. As origens manuais suportadas no ecrã são dinheiro, transferência bancária e outro registo manual. O ecrã apresenta movimentos recentes e permite navegar entre meses para consultar resultados por viatura e por motorista, excluindo registos anulados.

Os movimentos manuais são controlos operacionais e não criam automaticamente lançamentos contabilísticos. A associação de M-Pesa continua reservada ao fluxo backend que confirma o pagamento e o lançamento no ledger. A migration SQL e os testes de integração continuam por validar numa base descartável; a interface ainda não foi validada em dispositivo. Relatórios avançados, edição de movimentos, comprovativos anexos e sincronização offline continuam pendentes.

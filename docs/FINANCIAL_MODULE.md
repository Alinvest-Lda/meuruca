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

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

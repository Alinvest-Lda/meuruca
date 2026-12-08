# Arquitectura — Meuruca

## Stack
- Mobile: React Native + Expo + TypeScript (Android-first; iOS preparado para fase posterior).
- Backend: Supabase (Auth, PostgreSQL, Storage, Edge Functions quando apropriado).
- Dados locais: SQLite para operação offline.
- Relatórios: geração PDF no dispositivo ou backend conforme o tipo de documento.
- Notificações: notificações nativas.
- Painel web administrativo: fase posterior, sem substituir a experiência mobile.

## Domínios
1. Identidade e organizações: utilizadores, organizações proprietárias, membros e papéis.
2. Activos e operação: veículos, motoristas, modalidades e registos operacionais.
3. Financeiro: ledger, receitas, despesas, remunerações, contas e reconciliação.
4. Pagamentos: adaptadores C2B e B2C, pedidos, callbacks, consulta de estado e idempotência.
5. Subscrições: planos, períodos, pagamentos e política de acesso.
6. Documentos e evidências: comprovativos, contratos, recibos e relatórios.
7. Sincronização: outbox local, deduplicação, resolução de conflitos e trilho de auditoria.

## Separação financeira obrigatória
- Finanças da exploração: receitas e despesas de cada proprietário.
- Finanças da plataforma: subscrições e receitas do serviço Meuruca.
- Conta M-Pesa efectiva: saldo real da carteira empresarial.
- Ledger interno: atribuição contabilística por organização, veículo e actividade.
- Valores comprometidos: pagamentos iniciados mas ainda não liquidados.

O ledger interno não representa segregação bancária nem saldo efectivo por proprietário. Não assumir que uma carteira central pode custodiar ou redistribuir fundos de múltiplos proprietários sem autorização contratual e enquadramento regulamentar.

## M-Pesa
- C2B: inicia cobranças; só creditar receita após confirmação verificável.
- B2C: inicia desembolsos para beneficiários autorizados; só liquidar após confirmação verificável.
- Todas as chamadas são server-to-server. A app nunca recebe consumer keys, API keys, passwords ou segredos.
- Cada operação tem identificador interno, referência externa única, idempotency key, estado, timestamps e registo de auditoria.
- Estados mínimos: created, pending, succeeded, failed, expired, reversed, unknown.
- Callback não é prova suficiente sem validação segundo a especificação Vodacom; suportar consulta de estado e reconciliação.
- Repetição de pedido não pode criar um segundo movimento ou pagamento.
- B2C requer regras de autorização, limites, fundos e controlo de beneficiários.
- Falhas ambíguas ficam em estado de reconciliação; não repetir cegamente desembolsos.

## Segurança
- RLS em todas as tabelas tenant-scoped.
- Verificação de organização e papel no backend.
- Service-role e credenciais apenas em ambiente servidor.
- Auditoria append-only para eventos financeiros.
- Valores monetários em unidades inteiras (MZN centavos/unidade mínima definida), nunca float.
- Datas de negócio no servidor com timezone Africa/Maputo.
- Não armazenar PIN M-Pesa nem solicitar PIN na aplicação.

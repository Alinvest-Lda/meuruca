# Plano de milestones — Meuruca

## Regras de execução
- Desenvolver em blocos funcionais completos; evitar tarefas isoladas sem valor integrado.
- Trabalhar em branches de milestone; não desenvolver directamente em `main`.
- Cada milestone tem âmbito, entregáveis, critérios de aceitação e evidências.
- Não fazer deploy por cada commit. Deploy apenas após marco aprovado.
- Segredos nunca entram no repositório, app mobile ou logs.
- Percentagem de progresso só é actualizada com base em entregáveis implementados e verificados.

## M1 — Fundação da plataforma
**Objectivo:** estabelecer a fundação técnica, identidade, autenticação, isolamento multi-tenant e modelo financeiro seguro.

Blocos:
1. Estrutura React Native + Expo + TypeScript, navegação e design system acessível.
2. Supabase: configuração, migrations, autenticação, perfis, organizações e memberships.
3. Autorização multi-tenant e políticas RLS.
4. Modelo financeiro: contas, diário contabilístico (ledger), lançamentos, beneficiários e transacções.
5. Subscrições: planos, períodos, pagamentos e estados de acesso.
6. Camada backend para provedores de pagamento, com interfaces C2B/B2C; sem credenciais ou chamadas reais até configuração e validação.
7. Base offline: persistência local, fila de operações e estratégia de sincronização.
8. Testes automatizados, documentação e checklist de segurança.

Critérios de fecho:
- App inicia e compila em Android.
- Autenticação e recuperação de sessão funcionam.
- Utilizadores de uma organização não conseguem consultar dados de outra.
- Ledger impede lançamentos desequilibrados e alterações destrutivas ao histórico.
- Transacções externas têm referência idempotente e estados explícitos.
- Acesso por subscrição é validado no backend, nunca apenas na interface.
- Segredos ficam fora do cliente e do Git.
- Testes e migrations executados com evidência documentada.

## M2 — Operações e movimentos
Cadastro completo de veículos, motoristas, modalidades, receitas, despesas, combustível, manutenção, ocorrências e fecho diário; registo offline e associação dos movimentos aos activos.

## M3 — Operação financeira e contratos
Cobranças C2B, desembolsos B2C, remunerações, fornecedores, contratos, reservas, reconciliação, comprovativos e relatórios PDF. Activação real depende de credenciais, limites e autorização de produção da Vodacom.

## M4 — Consolidação e inteligência
Sincronização offline robusta, notificações, regras automáticas, análise de rentabilidade, relatórios avançados, monitorização, recuperação e preparação de publicação.

## Política de releases
Nenhum deployment intermédio. Cada release exige milestone fechado, revisão, testes, aprovação explícita e checklist de configuração do ambiente.

# Meuruca

**Gestão de Negócios sobre Rodas** — plataforma mobile-first para proprietários de veículos, motoristas e operadores em Moçambique.

## Objectivo

Gerir veículos e actividades de transporte, delivery, aluguer e serviços privados, com controlo operacional e financeiro por activo.

## Princípios

- Aplicação Android nativa como experiência principal (React Native + Expo).
- Backend Supabase/PostgreSQL com isolamento multi-tenant.
- Operação offline com sincronização controlada.
- Integração M-Pesa C2B para cobranças e B2C para desembolsos, executada exclusivamente no backend.
- Nenhuma operação financeira é considerada concluída sem confirmação verificável do fornecedor de pagamentos.
- Deploys apenas em marcos aprovados.
- Nenhum deploy, migration de produção, cobrança ou desembolso real sem autorização explícita.

## Metodologia

O desenvolvimento é organizado por milestones. M2 (operações e gestão da frota), M3 (gestão financeira, contratos e pagamentos) e M4 (sincronização, automação e inteligência) são desenvolvidos por blocos funcionais integrados. M1 é o fecho transversal final, não a primeira fase de construção.

Consultar:
- [Plano de milestones](./docs/PLANO_DE_MILESTONES.md)
- [Arquitectura](./docs/ARCHITECTURE.md)
- [Matriz de aceitação E2E](./docs/E2E_ACCEPTANCE_MATRIX.md)
- [Directivas de execução](./AGENTS.md)

## Estado de desenvolvimento

O repositório contém implementação funcional em evolução nos domínios de operações, armazenamento offline, sincronização documental e fundações financeiras. A integração contínua cobre TypeScript, testes automatizados, build Web e validações SQL/RLS em ambiente descartável.

A validação Android em dispositivo/emulador e a aceitação E2E transversal continuam a ser evidências próprias; não devem ser inferidas a partir do build Web ou do CI.

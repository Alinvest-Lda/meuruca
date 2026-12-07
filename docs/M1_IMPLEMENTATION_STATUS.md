# Registo de implementação M1 — 07 Dezembro 2026

## Implementado no repositório
- Estrutura inicial Expo Router + React Native + TypeScript.
- Exportação Web estática configurada para gerar a pasta `dist`.
- Dependências base de React DOM e React Native Web adicionadas para o preview web.
- Workflow GitHub Actions para typecheck e exportação Web em pushes de branches feature/milestone e pull requests para main.
- Projecto Vercel `meuruca` criado e ligado ao repositório `Alinvest-Lda/meuruca`, com produção associada a `main` e previews habilitados.
- Migration inicial com perfis, organizações, memberships, funções de autorização, RLS, ledger separado por âmbito, lançamentos de dupla entrada, transacções de pagamento e estrutura de subscrições.

## Ainda não validado
- A migration ainda não foi aplicada a um projecto Supabase.
- As políticas RLS e o isolamento entre tenants ainda não foram executados em testes reais.
- O ledger ainda precisa de testes de invariantes, concorrência e reversões.
- A exportação Web e o typecheck ainda aguardam execução no GitHub Actions/Vercel.
- Não foram configuradas credenciais Supabase nem credenciais M-Pesa.
- Não existe integração de dinheiro real activa.

## Próximos critérios técnicos
1. Aplicar migration numa instância Supabase de desenvolvimento.
2. Testar utilizadores de duas organizações e provar isolamento em todas as tabelas tenant-scoped.
3. Testar o ciclo draft -> posted, equilíbrio de débitos/créditos, idempotência e imutabilidade.
4. Implementar validação de subscrição no backend.
5. Implementar adaptadores simulados C2B/B2C e testes de estados, callbacks e reconciliação.
6. Obter um preview Vercel READY e corrigir eventuais erros de build antes de abrir PR para main.

## Regra de publicação
O projecto Vercel está ligado ao GitHub. Branches de trabalho geram previews; `main` é a branch de produção. Não integrar na main nem promover publicação de produção sem validação e aprovação explícita do milestone.

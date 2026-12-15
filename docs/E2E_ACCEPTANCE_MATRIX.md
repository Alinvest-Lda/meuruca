# Matriz de aceitação E2E — Meuruca

**Branch de trabalho:** `feature/M2-operations`  
**Modo de entrega:** intervenção transversal, validada por cenários ponta a ponta.  
**Produção:** fora do âmbito; sem migrations, pagamentos ou desembolsos reais.

## Objectivo

Validar o percurso completo dos dados e das acções do utilizador, desde a interface móvel até à persistência no Supabase, aos efeitos financeiros, à fila offline e à reconciliação. Um módulo não é considerado concluído apenas por compilar ou passar testes unitários.

## Regras de execução

1. Executar primeiro em ambiente local descartável, com dados sintéticos e organizações isoladas.
2. Usar adaptadores de pagamento simulados. Nenhum cenário pode contactar a carteira M-Pesa real.
3. Não aplicar migrations à base principal nem activar credenciais reais.
4. Cada cenário regista pré-condições, passos, resultado esperado, evidência e defeitos.
5. Falhas ambíguas de pagamento ficam em reconciliação; nunca repetir cegamente uma cobrança ou desembolso.
6. Dados monetários devem respeitar a precisão `numeric(18,2)` usada pelo ledger.
7. O fecho final exige execução em Android, além de CI, testes SQL e testes de integração.

## Cenários transversais

| ID | Percurso | Resultado obrigatório |
|---|---|---|
| E2E-01 | Registo/login → sessão → organização → membership | Actor e organização correctos; papel atribuído pelo backend; sem acesso cruzado |
| E2E-02 | Criar viatura → criar motorista → afectar | Relações pertencem à mesma organização; exclusividade de afectação respeitada |
| E2E-03 | Iniciar actividade → concluir com odómetro | Transições válidas; cronologia e leituras coerentes; histórico preservado |
| E2E-04 | Registar receita/despesa → consultar por viatura/motorista/período | Totais coerentes; anulados excluídos; valores não arredondados silenciosamente |
| E2E-05 | Abastecimento/manutenção → saúde da frota | Custos e alertas coerentes com os registos operacionais |
| E2E-06 | Ocorrência → investigação → resolução | Transições e notas auditáveis; evidências associadas à organização |
| E2E-07 | Fecho diário → reabertura justificada | Snapshot preservado; evento de reabertura e actor auditados |
| E2E-08 | Criar registo offline → terminar/reabrir app → sincronizar | Sem perda nem duplicação; fila isolada por organização e actor |
| E2E-09 | Documento offline → upload interrompido → recuperação → sincronização | UUID/metadados estáveis; integridade verificada; confirmação remota antes de limpar fila |
| E2E-10 | Perda de rede → reconexão com app aberta | Fila retomada sem exigir navegação ou reinício; backoff e idempotência respeitados |
| E2E-11 | C2B simulado → confirmação → lançamento por finalidade | Só pagamento confirmado é lançado; diário equilibrado; repetição idempotente |
| E2E-12 | B2C simulado → estado ambíguo → reconciliação | Sem reenvio cego; beneficiário, limite e autorização validados |
| E2E-13 | Estorno → relatórios operacionais/financeiros | Movimento original preservado; compensação auditada; totais corrigidos |
| E2E-14 | Subscrição expirada → gate de acesso → renovação simulada | Operações bloqueadas/libertadas segundo regra server-side |
| E2E-15 | Utilizador A/B e organização X/Y | RLS impede leitura, escrita, anexos e operações cruzadas |
| E2E-16 | Paginação, listas grandes e falhas parciais | Sem omissões, duplicações ou estado de interface enganador |

## Camadas de evidência

### A. Qualidade contínua
- Instalação reproduzível de dependências.
- TypeScript.
- Testes Jest de domínio, armazenamento e estados.
- Build Web para detectar regressões de compilação.

### B. Backend e dados
- Supabase local descartável.
- Cadeia completa de migrations.
- Testes SQL de constraints, triggers, RPC, RLS, ledger, pagamentos, subscrição e sincronização.
- Testes com pelo menos duas organizações e dois actores.

### C. Integração de serviços
- Fluxos de repositório com Supabase local.
- Fila SQLite e transporte remoto.
- Idempotência e recuperação após falha entre cada etapa.
- Adaptador M-Pesa exclusivamente simulado.

### D. Aplicação Android
- Percursos de navegação e formulários.
- Encerramento/reabertura da aplicação.
- Modo avião, rede restaurada e conectividade instável.
- Permissões de ficheiros, selecção, upload e recuperação documental.
- Verificação em dispositivo/emulador; build Web não substitui esta evidência.

## Critérios de fecho

- Todos os cenários críticos E2E-01 a E2E-15 aprovados, ou excepção formalmente aceite e documentada.
- Zero falhas críticas/altas de isolamento, integridade financeira, duplicação ou perda de dados.
- CI verde no SHA exacto validado.
- Migrations completas e testes SQL/RLS aprovados em ambiente descartável.
- Android validado com evidência reproduzível.
- Relatórios e estados da interface reconciliados com os dados persistidos.
- Revisão de dependências, configuração, segredos, recuperação e documentação operacional.
- Aprovação explícita antes de qualquer operação em produção.

## Estado inicial desta intervenção

- CI #804: TypeScript, Jest e build Web aprovados; job de base de dados ainda em execução na última consulta.
- Testes E2E Android automatizados ainda não estão configurados no workflow actual.
- A fila documental ainda não possui checksum criptográfico nem detecção de reconexão enquanto a app permanece aberta.
- A validação de valores financeiros no cliente foi reforçada para impedir precisão superior a duas casas decimais e centavos não representáveis com segurança.
- Nenhum cenário acima é considerado aprovado apenas por constar nesta matriz; cada um requer evidência da sua execução.

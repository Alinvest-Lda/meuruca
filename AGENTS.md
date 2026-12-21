# Directivas de execução — Meuruca

Estas directivas são obrigatórias para qualquer agente ou colaborador que intervenha no repositório.

## 1. Prioridade de execução

1. Resolver primeiro bloqueadores que impeçam a utilização correcta, segura ou completa dos fluxos de negócio.
2. Depois fechar percursos funcionais ponta a ponta, incluindo interface, domínio, persistência local, backend, permissões, estados de erro e recuperação.
3. Só depois tratar melhorias secundárias, cosméticas ou de conveniência.

Não priorizar funcionalidades isoladas quando existem bloqueadores de integridade, segurança, sincronização, consistência financeira ou operacional.

## 2. Intervenções integradas

- Trabalhar por blocos funcionais coerentes e transversais; não fragmentar o trabalho em micro-tarefas sem valor utilizável.
- Antes de alterar código, inspeccionar o fluxo completo e os seus consumidores, contratos, testes e dependências.
- Uma alteração só está concluída quando as camadas afectadas ficam coerentes entre si e a documentação relevante é actualizada.
- Evitar duplicação de lógica, atalhos locais e correcções que apenas escondam sintomas.
- Preservar compatibilidade, dados existentes, isolamento por organização e trilho de auditoria.
- Não declarar um percurso concluído por compilar ou passar testes unitários isolados.

## 3. Forma de trabalhar

- Trabalhar em branch de milestone; nunca desenvolver directamente em `main`.
- Reutilizar os contratos e padrões existentes antes de introduzir novas abstrações.
- Fazer alterações agrupadas por resultado funcional, com commits claros.
- Executar validações relevantes em ambiente local/descartável. Não introduzir testes ou operações que contactem serviços financeiros reais.
- Não criar migrations sem necessidade funcional demonstrada; validar sempre a cadeia completa em base de dados descartável.
- Não executar testes como substituto da implementação. A validação transversal E2E é uma etapa própria, após os fluxos estarem implementados.

## 4. Segurança e produção

- Nenhum deploy ou publicação, incluindo preview, sem autorização explícita do utilizador.
- Nenhuma migration, alteração de dados ou configuração na base de dados de produção sem autorização explícita e confirmação do ambiente-alvo.
- Não activar cobranças C2B, desembolsos B2C, credenciais reais ou qualquer operação financeira externa sem autorização específica.
- Segredos, tokens, PINs e credenciais nunca entram no repositório, bundle móvel, logs ou relatórios.
- Pagamentos ambíguos ficam em reconciliação; nunca repetir cegamente uma cobrança ou um desembolso.
- Usar exclusivamente adaptadores simulados em testes.

## 5. Sincronização e integridade

- SQLite é a fonte operacional local enquanto offline; a sincronização deve preservar identidade, organização, ordem, idempotência e auditabilidade.
- Nunca limpar uma operação ou documento da fila antes de confirmação remota verificável.
- Uma falha parcial deve permanecer visível e recuperável; não apresentar sucesso global quando o lote ficou incompleto.
- Documentos dependentes de entidades operacionais só podem ser enviados depois de as operações-pai estarem confirmadas.
- Reconexão com a aplicação aberta deve retomar o trabalho pendente sem exigir navegação, encerramento ou reinício.
- Retry deve respeitar backoff, limites, idempotência e estados terminais; não transformar estado desconhecido em falha definitiva sem reconciliação.

## 6. Evidência e comunicação

- Distinguir implementação, testes automatizados, validação SQL, validação de integração e validação Android real.
- Não afirmar que Android está validado sem evidência em dispositivo/emulador.
- Não atribuir percentagens de milestone sem avaliação integrada e critérios de saída documentados.
- Relatórios de fecho devem indicar resultado total e por milestone quando existirem evidências suficientes.
- Não enviar reports intermédios repetitivos. Comunicar bloqueios apenas quando exigirem decisão, acesso ou informação do utilizador.
- Não fazer deploy por iniciativa própria; aguardar autorização mesmo quando CI está verde.

## 7. Sequência e critérios

Seguir `docs/PLANO_DE_MILESTONES.md`: M2 → M3 → M4 → M1 (fecho integrado final). Não antecipar o fecho M1 nem somar a sua validação final como milestone de construção. Usar `docs/E2E_ACCEPTANCE_MATRIX.md` como referência de aceitação, sem marcar cenários como aprovados antes de existir evidência reproduzível.

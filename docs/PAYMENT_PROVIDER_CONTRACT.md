# Contrato de pagamentos M1

## Separação de ambientes
O M1 inclui apenas um adaptador determinístico de simulação. O adaptador não chama a Vodacom, não solicita PIN, não envia pedidos C2B/B2C e não movimenta fundos.

## Operações previstas
- `collection`: pedido C2B para o cliente autorizar a cobrança na carteira.
- `payout`: pedido B2C para desembolso para uma carteira individual.
- A modalidade de pagamento não equivale a levantamento físico em agente.
- Não existe suporte B2B na licença considerada nesta fase.

## Identidade e idempotência
Cada operação deve ter `organization_id`, `internal_reference` e `idempotency_key`. A base de dados impõe unicidade à referência interna e à chave idempotente; o identificador de transacção do provedor é único por provedor. Repetições com a mesma chave devem devolver a operação original, nunca criar um segundo pagamento.

Os campos de identidade e pedido (organização, provedor, direcção, valor, moeda, referência, chave idempotente e beneficiário) são imutáveis depois da criação. Os resultados do provedor só podem ser escritos por operações backend confiáveis.

## Estados e recuperação
- `created -> pending | failed | expired | indeterminate`
- `pending -> succeeded | failed | expired | indeterminate`
- `indeterminate -> pending | succeeded | failed | reversed`
- `succeeded -> reversed`
- `failed`, `expired` e `reversed` são estados terminais.

Uma operação `indeterminate` representa ausência de resposta conclusiva; não significa falha. Só pode ser resolvida por consulta de estado ou callback autenticado. Nunca repetir cegamente um B2C indeterminado. Um pagamento confirmado pode passar a `reversed` apenas após confirmação do provedor.

A migration `20261208000100_m1_payment_lifecycle.sql` acrescenta:
- trigger server-side que valida transições;
- bloqueio de criação, alteração de resultados e eliminação por clientes;
- imutabilidade dos campos de pedido;
- unicidade do identificador de transacção do provedor;
- retenção do registo para auditoria, usando reversão em vez de apagar.

## Requisitos para o adaptador real
- Credenciais C2B e B2C server-side, nunca no cliente.
- Confirmação documental dos endpoints e parâmetros específicos B2C.
- Validação de callbacks, referência e valor, com protecção contra replay.
- Query de estado antes de qualquer recuperação de resultado ambíguo.
- Limites por operação, beneficiário e organização, com aprovação/segregação de funções.
- Registo de auditoria e reconciliação diária.
- Sem execução real até aprovação operacional e confirmação de acesso de produção.

 
## Persistência idempotente e auditoria
A migration `20261208000200_m1_payment_idempotency_events.sql` acrescenta:
- função `create_payment_request`, executável apenas por `service_role`;
- impressão digital SHA-256 dos campos imutáveis do pedido;
- repetição da mesma chave e do mesmo conteúdo devolve a transacção existente;
- reutilização da chave com conteúdo diferente é rejeitada;
- validação de que a organização existe e que o beneficiário pertence à mesma organização e está activo;
- histórico append-only de criação, mudança de estado e actualização do resultado do provedor.

A função cria apenas o registo local em estado `created`. A chamada ao provedor deve ser uma etapa backend separada, com controlo de idempotência e recuperação de estados indeterminados.


A RPC de criação também exige e persiste o MSISDN no formato `258XXXXXXXXX`, incluindo-o no fingerprint imutável. Para B2C, exige beneficiário activo da mesma organização e confirma que o MSISDN corresponde ao número registado; para C2B, guarda o número do pagador. O MSISDN fica registado como snapshot da operação, mesmo que o contacto do beneficiário seja alterado posteriormente.


A RPC valida também que `p_created_by`, quando informado, é membro activo da organização indicada. A chave idempotente é globalmente única na tabela, pelo que os clientes backend devem gerar chaves imprevisíveis e únicas por operação; nunca reutilizar uma chave para outra operação.

O teste transaccional `supabase/tests/m1_payment_idempotency.sql` cobre repetição exacta, conflito de payload, associação do criador, validação do destino B2C, transições de estado e imutabilidade do histórico. Deve ser executado apenas num ambiente de desenvolvimento descartável, depois de aplicar as migrations correspondentes.

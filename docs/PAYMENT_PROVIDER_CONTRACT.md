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


## Eventos do provedor e reconciliação

A migration \`20261208000300_m1_provider_events_reconciliation.sql\` introduz:
- \`apply_payment_provider_event\`, RPC restrita a \`service_role\`;
- idempotência por \`provider + provider_event_id\`, com fingerprint do conteúdo;
- validação da referência interna, provedor, montante e referências externas/da transacção;
- aplicação apenas de estados finais/intermédios permitidos pela máquina de estados;
- tabela append-only \`payment_provider_events\`, além do histórico de alterações da transacção;
- \`list_payment_reconciliation_candidates\`, que devolve operações M-Pesa pendentes/indeterminadas antigas para consulta pelo backend, sem reenviar pagamentos.

A Edge Function \`payment-provider-event\` é um receptor de eventos de um gateway de integração controlado pela ALINVEST. Exige o segredo \`MEURUCA_PAYMENT_EVENT_GATEWAY_TOKEN\` no cabeçalho \`x-meuruca-event-token\` e usa a service role apenas no servidor. O segredo deve ser configurado nos secrets do Supabase e nunca no cliente.

**Limite de integração:** este receptor ainda não representa um webhook directo validado da Vodacom. A autenticação nativa, assinatura/cabeçalhos, formato do payload, política de retries e endpoints de consulta da Vodacom têm de ser confirmados documentalmente e implementados no adaptador próprio antes de ligar o fornecedor. Não configurar a Vodacom para enviar eventos directamente para este endpoint sem essa validação.

A reconciliação apenas lista operações antigas. Um worker backend deve consultar o estado no provedor, validar a resposta e só depois chamar a RPC de aplicação do evento. Não há reenvio automático de operações \`pending\` ou \`indeterminate\`.


## Worker de reconciliação

A Edge Function \`payment-reconciliation-worker\` executa consultas de estado, não inicia nem repete pagamentos. Exige:
- \`MEURUCA_RECONCILIATION_WORKER_TOKEN\` para invocação controlada;
- \`MEURUCA_MPESA_QUERY_ADAPTER_URL\` com HTTPS;
- \`MEURUCA_MPESA_QUERY_ADAPTER_TOKEN\` para autenticar o adaptador interno;
- \`SUPABASE_SERVICE_ROLE_KEY\`, exclusivamente no servidor.

O adaptador interno recebe provedor, direcção, referência interna, identificador de transacção conhecido, valor e moeda. Deve devolver \`event_id\`, estado, valor e identificador da transacção do provedor. A função valida o valor e a referência já conhecida antes de aplicar qualquer mudança. Respostas sem alteração de estado não criam novos eventos. Falhas de consulta não mudam o estado da operação.

O endpoint configurado é um contrato interno da ALINVEST, não um endpoint Vodacom presumido. A URL e a autenticação oficiais da consulta M-Pesa continuam por confirmar.

## Contabilização de pagamentos confirmados

A migration \`20261208000400_m1_payment_ledger_posting.sql\` cria:
- \`payment_ledger_postings\`, relação única entre pagamento e lançamento;
- RPC \`post_confirmed_payment_to_ledger\`, exclusiva do backend confiável;
- validação de pagamento \`succeeded\`, contas activas da mesma organização e lançamento de dupla entrada;
- idempotência: a repetição devolve o lançamento já criado.

A RPC recebe explicitamente as contas de débito e crédito. Não presume que uma cobrança é receita nem que um desembolso é despesa. A selecção das contas deve resultar da classificação da operação e de um mapeamento contabilístico aprovado para o respectivo fim. Pagamentos de plataforma exigem fluxo contabilístico separado. Reversões contabilísticas serão tratadas por lançamento compensatório, não por alteração de um lançamento publicado.

O teste \`supabase/tests/m1_payment_ledger_posting.sql\` cobre confirmação prévia, lançamento equilibrado, repetição idempotente e rejeição de uma segunda contabilização. Ainda não foi executado.

## Validação defensiva dos receptores internos

Os receptores de eventos e reconciliação limitam o corpo/resposta do adaptador a 16 KiB e validam os comprimentos dos identificadores e campos opcionais antes de chamar as RPCs. Resultados `succeeded` e `reversed` exigem uma referência de transacção do provedor. Respostas inválidas, excessivas ou sem referência não alteram o estado local. Estes controlos reduzem a superfície de entrada, mas não substituem a autenticação nativa e a validação criptográfica/documental do canal Vodacom.

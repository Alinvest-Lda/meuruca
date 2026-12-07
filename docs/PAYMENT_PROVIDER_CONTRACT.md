# Contrato de pagamentos M1

## Separação de ambientes
O M1 inclui apenas um adaptador determinístico de simulação. O adaptador não chama a Vodacom, não solicita PIN, não envia pedidos C2B/B2C e não movimenta fundos.

## Operações previstas
- `collection`: pedido C2B para o cliente autorizar a cobrança na carteira.
- `payout`: pedido B2C para desembolso para uma carteira individual.
- A modalidade de pagamento não equivale a levantamento físico em agente.
- Não existe suporte B2B na licença considerada nesta fase.

## Identidade e idempotência
Cada operação deve ter `organization_id`, `internal_reference` e `idempotency_key` únicos. Repetições com a mesma chave devem devolver a operação original, nunca criar um segundo pagamento.

## Estados
`created -> pending -> succeeded | failed | expired | indeterminate`

Uma operação `indeterminate` só pode ser resolvida por consulta de estado ou callback autenticado. Nunca repetir cegamente um B2C indeterminado. Um pagamento confirmado pode passar a `reversed` apenas após confirmação do provedor.

## Requisitos para o adaptador real
- Credenciais C2B e B2C server-side, nunca no cliente.
- Confirmação documental dos endpoints e parâmetros específicos B2C.
- Validação de callbacks, referência e valor, com protecção contra replay.
- Query de estado antes de qualquer recuperação de resultado ambíguo.
- Limites por operação, beneficiário e organização, com aprovação/segregação de funções.
- Registo de auditoria e reconciliação diária.
- Sem execução real até aprovação operacional e confirmação de acesso de produção.

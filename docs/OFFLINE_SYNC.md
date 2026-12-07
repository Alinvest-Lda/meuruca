# Persistência offline M1

O módulo `src/storage/offline-queue.ts` fornece uma fila SQLite local, separada por organização.

## Garantias
- Chave idempotente única impede duplicação local do mesmo comando.
- Operações ficam associadas à organização e ao tipo de comando.
- Estados: pending, processing, synced e failed.
- Tentativas e último erro ficam registados para diagnóstico.
- Operações processing abandonadas podem ser recuperadas após timeout.
- A fila nunca marca uma operação como sincronizada sem confirmação explícita do serviço remoto.

## Limites desta entrega
- Não existe ainda sincronizador de rede nem resolução de conflitos.
- A fila não deve guardar PIN, credenciais, tokens, nem dados de cartão.
- O backend continua a validar autorização, subscrição e idempotência. A existência de um comando local não constitui autorização.
- A política de retenção/limpeza de payloads sincronizados será definida antes da produção.

# Persistência offline M1

O módulo `src/storage/offline-queue.ts` fornece uma fila SQLite local, separada por organização.

## Garantias implementadas
- Chave idempotente impede duplicação local do mesmo comando.
- Reutilizar uma chave com outra organização, tipo de operação ou payload é rejeitado; não devolve silenciosamente o comando anteriormente guardado.
- Operações ficam associadas à organização e ao tipo de comando.
- Estados: pending, processing, synced e failed.
- A aquisição, confirmação, registo de falha e recuperação de operações abandonadas exigem o ID da organização e incluem-no na condição SQL; uma sessão de outra organização não pode alterar o estado de uma operação alheia.
- A aquisição de uma operação usa um UPDATE condicional e devolve sucesso apenas quando uma única linha muda para processing; sincronizadores concorrentes não devem assumir que ambos adquiriram a mesma operação.
- A transição para synced ou failed também confirma que a operação estava em processing.
- Tentativas e último erro ficam registados para diagnóstico.
- Operações processing abandonadas podem ser recuperadas após timeout.
- A fila nunca marca uma operação como sincronizada sem confirmação explícita do serviço remoto.

## Limites desta entrega
- Não existe ainda sincronizador de rede nem resolução de conflitos.
- A chave idempotente é globalmente única nesta versão SQLite; colisões entre organizações são rejeitadas. Uma futura migração poderá adoptar unicidade composta por organização, sem quebrar filas já existentes.
- Não existe política de backoff nem limite máximo de tentativas implementado.
- A fila não deve guardar PIN, credenciais, tokens, nem dados de cartão.
- O backend continua a validar autorização, subscrição e idempotência. A existência de um comando local não constitui autorização.
- A política de retenção/limpeza de payloads sincronizados será definida antes da produção.

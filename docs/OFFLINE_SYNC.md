# Persistência offline M1

O módulo `src/storage/offline-queue.ts` fornece uma fila SQLite local, separada por organização.

## Garantias implementadas
- Chave idempotente impede duplicação local do mesmo comando.
- Reutilizar uma chave com outra organização, tipo de operação ou payload é rejeitado.
- Operações ficam associadas à organização e ao tipo de comando.
- A aquisição, confirmação, registo de falha e recuperação de operações abandonadas exigem o ID da organização e incluem-no na condição SQL.
- A aquisição usa um UPDATE condicional; apenas uma chamada que altere uma linha considera a operação adquirida.
- A transição para synced ou failed confirma que a operação estava em processing.
- Os identificadores das operações são validados como inteiros positivos.
- O limite de leitura é validado como inteiro positivo e limitado a 200 registos.
- A recuperação rejeita intervalos nulos, negativos, NaN ou infinitos.
- O registo de falha exige motivo não vazio e limita o texto guardado a 500 caracteres.
- Tentativas e último erro ficam registados para diagnóstico.
- A fila nunca marca uma operação como sincronizada sem confirmação explícita do serviço remoto.

## Limites desta entrega
- Não existe ainda sincronizador de rede nem resolução de conflitos.
- A chave idempotente é globalmente única nesta versão SQLite; colisões entre organizações são rejeitadas.
- Não existe política de backoff nem limite máximo de tentativas.
- A fila não deve guardar PIN, credenciais, tokens, nem dados de cartão.
- O backend continua a validar autorização, subscrição e idempotência. A existência de um comando local não constitui autorização.
- A política de retenção/limpeza de payloads sincronizados será definida antes da produção.

## Testes
- Foi acrescentado `src/storage/offline-queue.test.ts` para cobrir entradas inválidas sem abrir a base SQLite.
- A execução automatizada destes novos testes e do build está pendente no workflow do commit `16a5c9c`.

# Sincronização offline

O módulo `src/storage/offline-queue.ts` mantém a fila SQLite local, separada por organização e pelo utilizador que criou cada operação. O módulo `src/storage/offline-sync.ts` acrescenta um executor de lote com transporte injectável.

## Garantias da fila
- Chave idempotente impede duplicação local do mesmo comando.
- Reutilizar uma chave com outra organização, utilizador, tipo de operação ou payload é rejeitado.
- Cada operação guarda o ID do utilizador autenticado no momento da criação; consulta, aquisição, confirmação, falha e recuperação filtram por organização e utilizador.
- A sincronização ignora qualquer registo cujo utilizador de origem não corresponda à sessão activa e o adaptador volta a validar a identidade imediatamente antes de cada RPC, protegendo também contra troca de conta durante um lote.
- Filas de versões antigas sem `actor_id` são isoladas em `failed`, ficam visíveis como pendência de revisão manual e nunca são atribuídas automaticamente ao utilizador actual.
- Aquisição, confirmação, registo de falha e recuperação incluem os IDs da organização e do utilizador na condição SQL.
- A aquisição é condicional; apenas uma chamada que altere uma linha adquire a operação.
- A confirmação de sucesso só ocorre depois de o transporte remoto resolver sem erro.
- IDs, limites, intervalos de recuperação e motivos de falha são validados.
- A fila não guarda PIN, credenciais, tokens nem dados de cartão.

## Executor de sincronização
- Processa um lote limitado (máximo de 50 operações por chamada).
- Dá prioridade às operações novas (`pending`) antes das tentativas adiadas (`failed`), para que uma fila de falhas em backoff não bloqueie trabalho novo.
- Operações ignoradas por ainda estarem em backoff ou por perderem uma disputa de aquisição não consomem o limite de envios do lote; o executor continua a procurar trabalho elegível dentro da janela de candidatos.
- Recupera operações que ficaram em processamento há mais de 10 minutos.
- Envia organização, utilizador esperado, tipo de operação, payload e chave idempotente ao adaptador remoto; o servidor compara o utilizador esperado com `auth.uid()` na mesma chamada RPC.
- Usa backoff exponencial: 1, 2, 4, 8, 16, 32 e depois 60 minutos.
- Limita a 8 tentativas; operações esgotadas ficam em estado failed para revisão, não são descartadas.
- Não processa operações de outra organização nem de outro utilizador.
- Devolve contagens de sincronizadas, falhadas, ignoradas e tentativas esgotadas.

## Transporte remoto implementado
`src/storage/supabase-offline-transport.ts` envia os comandos para a RPC `sync_fleet_operation`. A migração `20261212010000_m4_offline_fleet_sync_receiver.sql` valida sessão, membership, permissões, subscrição, formato e allowlist de operações; confirma que viaturas e motoristas referenciados pertencem à organização; a chave idempotente é persistida no servidor e só pode ser reproduzida pelo utilizador que a criou. Os sete formulários de criação da frota usam o mesmo fluxo: envio remoto e, apenas perante erro transitório de rede, fallback para SQLite com a mesma chave.

O contrato do transporte remoto exige:
1. enviar a chave idempotente ao servidor e garantir idempotência também no backend;
2. validar sessão, membership, permissões e subscrição no servidor;
3. rejeitar payload inválido e verificar referências pertencentes à mesma organização;
4. não tratar a organização indicada pelo cliente como prova de autorização;
5. verificar o utilizador de origem antes de devolver qualquer resultado idempotente;
6. devolver sucesso apenas após confirmação persistida no servidor;
7. classificar erros transitórios/permanentes na camada de integração.

O transporte é injectado para manter os testes independentes da rede. A resolução de conflitos em operações posteriores de edição/remoção e transições incompatíveis continua pendente.

## Limites ainda abertos
- A resolução de conflitos (edição concorrente, registos apagados ou transições incompatíveis) requer regras por tipo de operação.
- Anexos/documentos precisam de upload separado, metadados idempotentes e políticas de retenção.
- A fila local usa chave idempotente global e rejeita colisões entre organizações.
- A limpeza/retenção dos payloads sincronizados será definida antes de produção.
- A configuração de headers COOP/COEP no hosting de produção deverá ser confirmada antes de reactivar a publicação Web.

## Testes
- `offline-queue.test.ts`: validação de entradas e obrigatoriedade da identidade do utilizador.
- `offline-sync.test.ts`: backoff, elegibilidade, envio idempotente, falha de transporte, isolamento por organização/utilizador e prevenção de starvation por retries adiados.
- A execução #48947188912 confirmou migrations e testes SQL/RLS, mas falhou no typecheck por duas assinaturas desactualizadas nos testes, já corrigidas. Foram acrescentados testes para troca de conta, isolamento de idempotência entre membros da mesma organização e referências de viaturas entre organizações. A nova execução do CI deverá validar TypeScript, Jest, build Web e a cadeia SQL completa.


## Cache offline de documentos (M2)
- A listagem online guarda em SQLite os metadados devolvidos pela consulta autenticada e limitada à organização.
- Apenas uma consulta completa (sem filtro por viatura/motorista) substitui o snapshot local; a substituição é transaccional e remove do cache os documentos que já não existem na resposta autorizada do servidor. Consultas filtradas nunca apagam partes do snapshot.
- Quando a rede falha, a listagem combina cache local e uploads pendentes, isolando sempre por organização e utilizador.
- O cache contém metadados, não os binários; abrir/transferir o ficheiro continua a exigir conectividade e URL assinado.
- Os registos remotos prevalecem sobre cache antigo; uploads pendentes não substituem registos remotos.
- A sincronização de documentos continua dependente de as entidades referenciadas já existirem no servidor. O executor global de operações deve correr antes do upload dos documentos; a fila de documentos não cria nem sincroniza viaturas/motoristas por si só.


## Integridade e recuperação de ficheiros documentais (M2)
- O binário pendente é copiado para a pasta privada e persistente da aplicação antes de qualquer tentativa remota; a fila SQLite conserva URI, tamanho, MIME type, nome e metadados idempotentes.
- Antes de uma recuperação manual, a aplicação verifica se a cópia privada ainda existe e se o tamanho corresponde ao registado.
- Se a cópia estiver ausente ou com tamanho divergente, o utilizador pode seleccionar novamente o ficheiro. A recuperação exige o mesmo nome, formato e tamanho, preserva o UUID e os metadados originais e repõe o contador de tentativas.
- O ficheiro recuperado passa novamente pela validação de tamanho e tipo durante o upload. A verificação de tamanho não prova igualdade binária; a confirmação final depende da validação do conteúdo e do servidor.
- Se a cópia existir e tiver o tamanho esperado, o retry individual usa-a directamente. Uma falha de rede mantém a cópia local na fila.
- A recuperação não cria um novo documento nem altera a referência documental no servidor.
- A recuperação automática ao detectar reconexão e a validação criptográfica/checksum do conteúdo permanecem pendentes.
## Coordenação da sincronização da frota e documentos
- A reconexão e o regresso ao primeiro plano executam primeiro a fila operacional da organização/utilizador.
- O upload documental só é iniciado quando o lote operacional não reporta falhas, rejeições, operações adiadas/em disputa ou tentativas esgotadas.
- Esta barreira evita enviar metadados de documentos que dependem de viaturas ou motoristas ainda não confirmados no servidor. É conservadora: uma operação operacional pendente pode adiar documentos não relacionados até a fila ficar resolvida.
- A coordenação está isolada em `src/storage/fleet-sync-coordinator.ts` e coberta por testes de sucesso, falha, rejeição, backoff/disputa e erro de armazenamento.

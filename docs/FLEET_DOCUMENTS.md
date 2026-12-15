# Documentos e comprovativos da frota

## Modelo de segurança e dados

- O bucket `fleet-documents` é privado; não existem URLs públicas.
- Tipos aceites: PDF, JPEG, PNG e WebP, até 15 MiB por ficheiro.
- Cada documento tem metadados tenant-scoped, entidade associada (viatura ou motorista), tipo, número, emissão, validade, nome, MIME, tamanho, autor e estado de carregamento (`pending` ou `available`).
- O caminho do objecto é determinístico e validado: `organization/entity-type/entity-id/document-id/file-name`.
- Só owner, admin e manager com subscrição de frota activa podem consultar ou carregar documentos. Motoristas e utilizadores externos não recebem acesso aos ficheiros nesta primeira fase.
- A política de Storage exige um registo de metadados prévio e confere organização, autor, tamanho e MIME. O retry de upload só é permitido enquanto o documento estiver `pending`; documentos disponíveis não podem ser sobrescritos nem apagados por clientes autenticados.
- Os metadados são imutáveis, excepto a transição única `pending` → `available`, permitida apenas quando o objecto existe no bucket. Uma substituição cria um novo registo ligado ao documento anterior por `replaces_document_id`; os originais permanecem para auditoria.
- A aplicação deve gerar URLs assinadas de curta duração depois de consultar os metadados. Nunca guardar URLs assinadas como referência permanente.

## Tipos de documento

- Viatura: livrete/registo, seguro, inspecção, imposto/licença, fotografia, factura de manutenção, comprovativo de combustível, evidência de ocorrência e outros.
- Motorista: carta de condução, contrato de trabalho/prestação, certificado de formação e outros.

## Validade e alertas

A consulta de vencimentos deve usar `expires_on` e o fuso `Africa/Maputo`. Regras propostas: vencido, vence em 7 dias, 30 dias e 60 dias. A ausência de data de validade não deve ser interpretada como documento válido. Alertas e notificações serão implementados numa intervenção separada.

## Ciclo de carregamento

1. Criar primeiro o registo de metadados com estado `pending` e obter o seu ID.
2. Carregar o ficheiro para o caminho determinístico no bucket privado. O retry do mesmo upload é permitido apenas enquanto estiver pendente.
3. Confirmar no servidor a transição `pending` → `available`; o trigger verifica que o objecto já existe. Se falhar, manter pendente e permitir retry controlado.
4. Para substituição, carregar novo registo com `replaces_document_id`; nunca sobrescrever um documento disponível.
5. Gerar URL assinada apenas após confirmação de que o objecto existe e o utilizador continua autorizado.

## Pendências técnicas

A camada de serviço cria metadados, carrega ficheiros, finaliza o estado, lista documentos, gera links assinados de curta duração e classifica vencimentos em janelas de 7/30/60 dias. Ainda faltam o picker nativo/Web na interface, a cópia local persistente, a fila offline de binários, a limpeza controlada de uploads incompletos e a interface de alertas. Não carregar conteúdo binário na RPC de sincronização JSON (limite actual de 32 KB).

# Documentos e comprovativos da frota

## Modelo de segurança e dados

- O bucket `fleet-documents` é privado; não existem URLs públicas.
- Tipos aceites: PDF, JPEG, PNG e WebP, até 15 MiB por ficheiro.
- Cada documento tem metadados tenant-scoped, entidade associada (viatura ou motorista), tipo, número, emissão, validade, nome, MIME, tamanho e autor.
- O caminho do objecto é determinístico e validado: `organization/entity-type/entity-id/document-id/file-name`.
- Só owner, admin e manager com subscrição de frota activa podem consultar ou carregar documentos. Motoristas e utilizadores externos não recebem acesso aos ficheiros nesta primeira fase.
- A política de Storage exige um registo de metadados prévio e confere organização, autor, tamanho e MIME. Não há permissões de overwrite nem delete para clientes autenticados.
- Os metadados são imutáveis. Uma substituição cria um novo registo ligado ao documento anterior por `replaces_document_id`; os originais permanecem para auditoria.
- A aplicação deve gerar URLs assinadas de curta duração depois de consultar os metadados. Nunca guardar URLs assinadas como referência permanente.

## Tipos de documento

- Viatura: livrete/registo, seguro, inspecção, imposto/licença, fotografia, factura de manutenção, comprovativo de combustível, evidência de ocorrência e outros.
- Motorista: carta de condução, contrato de trabalho/prestação, certificado de formação e outros.

## Validade e alertas

A consulta de vencimentos deve usar `expires_on` e o fuso `Africa/Maputo`. Regras propostas: vencido, vence em 7 dias, 30 dias e 60 dias. A ausência de data de validade não deve ser interpretada como documento válido. Alertas e notificações serão implementados numa intervenção separada.

## Ciclo de carregamento

1. Criar primeiro o registo de metadados e obter o seu ID.
2. Carregar o ficheiro para o caminho determinístico no bucket privado.
3. Se o carregamento falhar, manter o metadado como pendente apenas numa futura camada de estado local; não apresentar o documento como disponível.
4. Para substituição, carregar novo registo com `replaces_document_id`; nunca sobrescrever o objecto anterior.
5. Gerar URL assinada apenas após confirmação de que o objecto existe e o utilizador continua autorizado.

## Pendências técnicas

A migration cria o modelo e as políticas de acesso, mas o picker, cópia local, upload retomável, fila offline de binários, limpeza de uploads incompletos e interface de alertas ainda não estão implementados. Não carregar conteúdo binário na RPC de sincronização JSON (limite actual de 32 KB).

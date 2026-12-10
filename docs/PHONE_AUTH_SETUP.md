# Autenticação por número de telemóvel

O Meuruca mantém o acesso por e-mail e palavra-passe e acrescenta uma alternativa por número de telemóvel com código de utilização única (OTP) enviado por SMS.

## Fluxo suportado

- Registo por telemóvel: nome + número → envio de OTP → confirmação do código → sessão autenticada.
- Entrada por telemóvel: número já registado → envio de OTP → confirmação do código.
- O fluxo de entrada usa `shouldCreateUser: false`, para não criar silenciosamente uma conta nova quando o utilizador escolhe entrar.
- Os números moçambicanos com 9 dígitos são normalizados para o indicativo `+258`. Também são aceites números internacionais em formato E.164.
- O e-mail e a palavra-passe continuam disponíveis sem alteração.
- O perfil recebe o número associado à identidade do Supabase Auth através da migration `20261208001900_m2_phone_auth_profile_sync.sql`.

## Configuração obrigatória no Supabase

Antes de disponibilizar autenticação por SMS num ambiente:

1. Abrir o projecto Supabase principal e entrar em **Authentication → Sign In / Providers → Phone**.
2. Activar Phone provider.
3. Configurar um fornecedor SMS suportado pelo Supabase e as respectivas credenciais.
4. Configurar o modelo da mensagem para incluir o token OTP disponibilizado pelo Supabase.
5. Definir uma duração de OTP adequada e limites de envio/verificação para reduzir abuso.
6. Testar o envio e a recepção com números de teste autorizados antes de produção.

A implementação no cliente não activa por si só o fornecedor SMS. Sem Phone provider e fornecedor SMS configurados, o envio do código não funcionará.

## Regras de segurança e operação

- O código SMS é verificado pelo Supabase Auth; o cliente nunca compara ou valida OTP localmente.
- A aplicação não guarda o código OTP.
- A sessão autenticada segue o mesmo mecanismo de persistência seguro já usado pela aplicação.
- O telefone fica associado ao mesmo utilizador Supabase, preservando as memberships e organizações existentes.
- Utilizadores que já entram por e-mail podem associar ou alterar o telefone na área autenticada. A aplicação usa `auth.updateUser({ phone })` e confirma o código com `verifyOtp({ type: 'phone_change' })`; assim, o telefone passa a ser uma credencial alternativa da mesma conta, sem criar um utilizador duplicado.
- A migration sincroniza o telefone no perfil quando a identidade é criada ou o telefone é alterado no Auth.

## Estado

Código implementado na branch `feature/M2-operations`. A activação do fornecedor SMS, os testes de entrega OTP e a aplicação da migration no Supabase principal permanecem dependentes da configuração e validação do ambiente. Não aplicar a migration antes da validação da cadeia completa de migrations M1/M2.

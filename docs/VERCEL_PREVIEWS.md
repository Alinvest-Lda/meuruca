# Vercel — acompanhamento do Meuruca

## Objectivo
O Vercel hospeda a versão Web estática de acompanhamento e gera previews para branches/PRs. A aplicação Android continua a ser compilada e distribuída separadamente com Expo/EAS.

## Configuração
- Repositório: Alinvest-Lda/meuruca
- Branch de produção: main (não publicar até aprovação do marco)
- Branch de desenvolvimento: feature/M1-foundation
- Build: npm run build:web
- Output: dist
- Node.js: 22.x
- Framework: Other / Expo Web export

## Política de deploy
1. Cada push à branch de trabalho gera preview, depois de o projecto Vercel estar ligado.
2. Pull requests para main executam CI e geram preview para validação.
3. A main é a única branch de produção e só recebe código após aprovação explícita do marco.
4. Não configurar deploy manual/CLI fora dos marcos.
5. Não adicionar segredos ao repositório. Variáveis públicas Supabase só depois da criação/verificação do projecto; service role e credenciais M-Pesa são exclusivamente server-side.

## Limitações
O preview Web é uma representação de acompanhamento, não substitui testes num dispositivo Android. Recursos nativos (notificações, armazenamento seguro e funcionalidades dependentes do dispositivo) exigem validação Android.

# Servidor do Brasil Chat Online

Faz três coisas: **login com Google**, **venda de moedas com a Stripe** e **controle do saldo**. Eu não consegui rodar nem testar este código aqui, então teste tudo em modo de teste antes de cobrar alguém de verdade.

## 1. Rodar no seu computador

1. Instale o Node.js 20 ou mais novo.
2. Na pasta do projeto: `npm install`
3. Copie `.env.example` para `.env` e preencha (passos 2 e 3 abaixo).
4. `npm start`

## 2. Login com Google

1. Entre em console.cloud.google.com e crie um projeto.
2. Em **APIs e serviços > Tela de consentimento OAuth**, configure o nome do app.
3. Em **Credenciais > Criar credenciais > ID do cliente OAuth** (tipo Aplicativo da Web).
4. Em "URIs de redirecionamento autorizados", coloque `BASE_URL/auth/google/callback` (ex.: `http://localhost:3000/auth/google/callback`).
5. Copie o ID e o segredo para `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`.

**Outros logins** (Facebook, Discord, Apple): instale a estratégia do passport (ex.: `passport-facebook`), copie o bloco do Google em `server.js` e troque o prefixo do id (`facebook:`). Cada serviço tem seu próprio painel para criar as chaves.

## 3. Pagamentos (Stripe)

1. Crie uma conta em stripe.com e complete o cadastro da empresa (para vender no Brasil você precisa de CPF ou CNPJ).
2. Em modo de teste, copie a chave secreta para `STRIPE_SECRET_KEY`.
3. **Desenvolvedores > Webhooks > Adicionar endpoint**: URL `BASE_URL/webhook`, eventos `checkout.session.completed` e `checkout.session.async_payment_succeeded`. Copie o "segredo de assinatura" para `STRIPE_WEBHOOK_SECRET`.
4. Para testar localmente, use a Stripe CLI: `stripe listen --forward-to localhost:3000/webhook`.
5. Pague com o cartão de teste `4242 4242 4242 4242` (qualquer data futura e CVC).
6. Para aceitar Pix, ative-o nas configurações de pagamento da Stripe e troque `["card"]` por `["card", "pix"]` em `server.js`.

Os pacotes e preços ficam no objeto `PACKS` no começo de `server.js` (valores em centavos).

## 4. Colocar no ar

Use Render, Railway, Fly.io ou similar. Defina as variáveis do `.env` no painel, com `NODE_ENV=production` e `BASE_URL` com o endereço https do serviço. O banco SQLite precisa de **disco persistente** (aponte `DB_PATH` para ele); sem isso, os saldos somem a cada reinício. Para crescer, troque por Postgres. Atualize também os endereços no Google e na Stripe.

## 5. O site já vem pronto

A pasta `public/` tem o site completo, servido pelo próprio servidor (abra `BASE_URL` no navegador). Ele inclui:

- lista de salas ao vivo com filtro por categoria
- abrir e encerrar a própria sala
- chat em tempo real (WebSocket), com limite de uma mensagem a cada 0,8 s e 140 caracteres
- presentes (🌹 5, ❤️ 10, 🎁 20, 👑 50 moedas) que aparecem para todos na sala
- ranking dos 10 que mais enviaram presentes
- compra de moedas e login com Google

Como o site e o servidor ficam no mesmo endereço, `FRONTEND_URL` e `BASE_URL` devem ser iguais. Se quiser hospedar o site em outro lugar, ajuste o CORS e o cookie de sessão.

Salas somem da lista 6 horas depois de abertas. As últimas 40 mensagens de cada sala ficam só na memória do servidor e se perdem ao reiniciá-lo.

## Importante

- **O app publicado no Claude não conversa com este servidor.** Ele só aceita login pela conta Claude. O que está lá serve de protótipo da tela.
- **Não há vídeo ao vivo.** As salas funcionam por chat e presentes. Vídeo exige um serviço de transmissão (como LiveKit ou Agora), moderação e verificação de idade.
- **Moderação (incluída, básica):** qualquer pessoa pode denunciar uma mensagem; o anfitrião pode silenciar alguém na própria sala; quem estiver em `ADMIN_EMAILS` vê o botão "Denúncias" e pode banir a conta; `BAD_WORDS` esconde palavras no chat. Isso não substitui uma equipe de moderação, e os termos de uso precisam dizer o que é proibido. A confirmação de 18 anos é só uma declaração, não uma verificação de idade.
- **Antes de vender de verdade:** é preciso ter CPF ou CNPJ para a Stripe, emitir nota fiscal, ter termos de uso e política de privacidade (LGPD), e definir como repassar dinheiro a criadores (isso não está incluído aqui).
- **Segurança:** nunca coloque o `.env` no GitHub. Mantenha o webhook com a verificação de assinatura que já está no código.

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

## 5. Como o site chama o servidor

Todas as chamadas precisam de `credentials: "include"` para enviar o cookie de login.

- `GET /auth/google` abre o login (redirecione o navegador para lá)
- `GET /me` retorna `{ id, name, coins }`
- `GET /packs` lista os pacotes
- `POST /checkout` com `{ "pack": "p500" }` retorna `{ url }`; redirecione o navegador para essa url
- `POST /spend` com `{ "amount": 10 }` gasta moedas (use para os presentes)
- `POST /logout`

```js
const r = await fetch(API + "/checkout", {
  method: "POST",
  credentials: "include",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ pack: "p500" }),
});
location.href = (await r.json()).url;
```

## Importante

- **O app publicado no Claude não consegue falar com este servidor.** Ele só aceita login pela conta Claude. Para usar login Google e moedas reais, o site do chat precisa ser hospedado fora, junto com este servidor. O que está publicado agora serve de protótipo da tela.
- **Antes de vender de verdade:** é preciso ter CNPJ ou CPF para a Stripe, emitir nota fiscal, ter termos de uso e política de privacidade (LGPD), e definir como repassar dinheiro a criadores (isso não está incluído aqui).
- **Segurança:** nunca coloque o `.env` no GitHub. Mantenha o webhook com a verificação de assinatura que já está no código.

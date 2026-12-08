require("dotenv").config();
const express = require("express");
const cors = require("cors");
const session = require("express-session");
const passport = require("passport");
const GoogleStrategy = require("passport-google-oauth20").Strategy;
const Stripe = require("stripe");
const Database = require("better-sqlite3");
const http = require("http");
const path = require("path");
const { WebSocketServer } = require("ws");

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const db = new Database(process.env.DB_PATH || "data.db");
const prod = process.env.NODE_ENV === "production";

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT, email TEXT, coins INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS payments (
  session_id TEXT PRIMARY KEY, user_id TEXT, coins INTEGER, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, cat TEXT, emoji TEXT, descr TEXT,
  host_id TEXT, host_name TEXT, created_at INTEGER, ended INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS rank (
  user_id TEXT PRIMARY KEY, name TEXT, pts INTEGER NOT NULL DEFAULT 0
);
`);

// Preços em centavos de real. Só o servidor decide preço e quantidade.
const PACKS = {
  p100: { coins: 100, price: 500, label: "100 moedas" },
  p500: { coins: 500, price: 2000, label: "500 moedas" },
  p1200: { coins: 1200, price: 4000, label: "1200 moedas" },
};

const app = express();
app.set("trust proxy", 1);

// O webhook precisa do corpo bruto, por isso vem ANTES do express.json().
app.post("/webhook", express.raw({ type: "application/json" }), (req, res) => {
  let event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      req.headers["stripe-signature"],
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (e) {
    return res.status(400).send("assinatura inválida");
  }
  if (
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded"
  ) {
    const s = event.data.object;
    if (s.payment_status === "paid") {
      credit(s.id, s.metadata.user_id, Number(s.metadata.coins));
    }
  }
  res.json({ received: true });
});

// Credita uma única vez por pagamento (session_id é chave primária).
function credit(sessionId, userId, coins) {
  db.transaction(() => {
    const r = db
      .prepare("INSERT OR IGNORE INTO payments VALUES (?,?,?,?)")
      .run(sessionId, userId, coins, Date.now());
    if (r.changes) {
      db.prepare("UPDATE users SET coins = coins + ? WHERE id = ?").run(coins, userId);
    }
  })();
}

app.use(cors({ origin: process.env.FRONTEND_URL, credentials: true }));
app.use(express.json());
const sessionMiddleware = (
  session({
    proxy: true,
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: prod,
      sameSite: "lax",
      maxAge: 30 * 24 * 3600 * 1000,
    },
  })
);
app.use(sessionMiddleware);
app.use(passport.initialize());
app.use(passport.session());

passport.serializeUser((u, done) => done(null, u.id));
passport.deserializeUser((id, done) =>
  done(null, db.prepare("SELECT * FROM users WHERE id = ?").get(id) || false)
);

passport.use(
  new GoogleStrategy(
    {
      clientID: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      callbackURL: process.env.BASE_URL + "/auth/google/callback",
    },
    (accessToken, refreshToken, profile, done) => {
      const id = "google:" + profile.id;
      db.prepare(
        `INSERT INTO users (id, name, email) VALUES (?,?,?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name`
      ).run(id, profile.displayName, (profile.emails && profile.emails[0] && profile.emails[0].value) || null);
      done(null, db.prepare("SELECT * FROM users WHERE id = ?").get(id));
    }
  )
);

// Para outros logins (Facebook, Discord, Apple...), repita o bloco acima
// com a estratégia do passport correspondente e um prefixo de id diferente.
app.get("/auth/google", passport.authenticate("google", { scope: ["profile", "email"] }));
app.get(
  "/auth/google/callback",
  passport.authenticate("google", { failureRedirect: process.env.FRONTEND_URL + "?login=erro" }),
  (req, res) => res.redirect(process.env.FRONTEND_URL)
);
app.post("/logout", (req, res) => req.logout(() => res.json({ ok: true })));

function requireLogin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "faça login" });
  next();
}

app.get("/me", requireLogin, (req, res) =>
  res.json({ id: req.user.id, name: req.user.name, coins: req.user.coins })
);

app.get("/packs", (req, res) =>
  res.json(Object.entries(PACKS).map(([id, p]) => ({ id, ...p })))
);

app.post("/checkout", requireLogin, async (req, res) => {
  const pack = PACKS[req.body.pack];
  if (!pack) return res.status(400).json({ error: "pacote inválido" });
  try {
    const s = await stripe.checkout.sessions.create({
      mode: "payment",
      // Depois de ativar o Pix no painel da Stripe, use ["card", "pix"].
      payment_method_types: ["card"],
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "brl",
            unit_amount: pack.price,
            product_data: { name: "Brasil Chat Online: " + pack.label },
          },
        },
      ],
      metadata: { user_id: req.user.id, coins: String(pack.coins) },
      success_url: process.env.FRONTEND_URL + "?compra=ok",
      cancel_url: process.env.FRONTEND_URL + "?compra=cancelada",
    });
    res.json({ url: s.url });
  } catch (e) {
    res.status(500).json({ error: "não foi possível iniciar o pagamento" });
  }
});

// Gasto de moedas (presentes). O saldo só muda aqui, no servidor.
app.post("/spend", requireLogin, (req, res) => {
  const amount = Number(req.body.amount);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 1000) {
    return res.status(400).json({ error: "valor inválido" });
  }
  const r = db
    .prepare("UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?")
    .run(amount, req.user.id, amount);
  if (!r.changes) return res.status(402).json({ error: "moedas insuficientes" });
  res.json({ coins: db.prepare("SELECT coins FROM users WHERE id = ?").get(req.user.id).coins });
});

// ---------- Salas, ranking e chat em tempo real ----------
const ROOM_CATS = ["Conversa", "Música", "Games", "Culinária", "Esportes", "Aprender"];
const GIFTS = { "🌹": 5, "❤️": 10, "🎁": 20, "👑": 50 };
const SIX_HOURS = 6 * 3600 * 1000;
const history = new Map(); // roomId -> últimas 40 mensagens

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
const online = (id) =>
  [...wss.clients].filter((c) => c.roomId === id && c.readyState === 1).length;

app.use(express.static(path.join(__dirname, "public")));

app.get("/rooms", (req, res) => {
  const rows = db
    .prepare("SELECT * FROM rooms WHERE ended = 0 AND created_at > ? ORDER BY created_at DESC LIMIT 60")
    .all(Date.now() - SIX_HOURS);
  res.json(
    rows.map((r) => ({
      id: r.id, name: r.name, cat: r.cat, emoji: r.emoji, desc: r.descr,
      host: r.host_name, hostId: r.host_id, viewers: online(r.id),
    }))
  );
});

app.post("/rooms", requireLogin, (req, res) => {
  const name = String(req.body.name || "").trim().slice(0, 30);
  if (!name) return res.status(400).json({ error: "Dê um nome à sala." });
  const cat = ROOM_CATS.includes(req.body.cat) ? req.body.cat : "Conversa";
  const emoji = String(req.body.emoji || "💬").slice(0, 4);
  const desc = String(req.body.desc || "").trim().slice(0, 60);
  const r = db
    .prepare("INSERT INTO rooms (name, cat, emoji, descr, host_id, host_name, created_at) VALUES (?,?,?,?,?,?,?)")
    .run(name, cat, emoji, desc, req.user.id, req.user.name, Date.now());
  res.json({ id: Number(r.lastInsertRowid) });
});

app.delete("/rooms/:id", requireLogin, (req, res) => {
  const id = Number(req.params.id);
  const r = db.prepare("UPDATE rooms SET ended = 1 WHERE id = ? AND host_id = ?").run(id, req.user.id);
  if (!r.changes) return res.status(404).json({ error: "Sala não encontrada." });
  history.delete(id);
  wss.clients.forEach((c) => c.roomId === id && c.close());
  res.json({ ok: true });
});

app.get("/rank", (req, res) =>
  res.json(db.prepare("SELECT name, pts FROM rank ORDER BY pts DESC LIMIT 10").all())
);

// Só aceita WebSocket vindo do próprio site e já com a sessão de login.
server.on("upgrade", (req, socket, head) => {
  if (!req.url.startsWith("/ws") || req.headers.origin !== process.env.BASE_URL) {
    socket.destroy();
    return;
  }
  const res = new http.ServerResponse(req);
  sessionMiddleware(req, res, () =>
    passport.initialize()(req, res, () =>
      passport.session()(req, res, () =>
        wss.handleUpgrade(req, socket, head, (ws) => {
          ws.user = req.user || null;
          wss.emit("connection", ws, req);
        })
      )
    )
  );
});

function broadcast(roomId, msg) {
  const data = JSON.stringify(msg);
  wss.clients.forEach((c) => c.roomId === roomId && c.readyState === 1 && c.send(data));
}
function remember(roomId, msg) {
  const h = history.get(roomId) || [];
  h.push(msg);
  if (h.length > 40) h.shift();
  history.set(roomId, h);
}

wss.on("connection", (ws, req) => {
  const roomId = Number(new URL(req.url, "http://x").searchParams.get("room"));
  const room = db.prepare("SELECT * FROM rooms WHERE id = ? AND ended = 0").get(roomId);
  if (!room) return ws.close();
  ws.roomId = roomId;
  let last = 0;
  ws.send(JSON.stringify({ type: "history", messages: history.get(roomId) || [] }));
  broadcast(roomId, { type: "viewers", n: online(roomId) });

  ws.on("message", (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!ws.user) return ws.send(JSON.stringify({ type: "error", text: "Entre para participar." }));
    if (Date.now() - last < 800) return;
    last = Date.now();

    if (m.type === "chat") {
      const text = String(m.text || "").trim().slice(0, 140);
      if (!text) return;
      const msg = { type: "chat", user: ws.user.name, text, ts: Date.now() };
      remember(roomId, msg);
      broadcast(roomId, msg);
    } else if (m.type === "gift") {
      const price = GIFTS[m.emoji];
      if (!price) return;
      const r = db
        .prepare("UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?")
        .run(price, ws.user.id, price);
      if (!r.changes) return ws.send(JSON.stringify({ type: "error", text: "Moedas insuficientes." }));
      db.prepare(
        `INSERT INTO rank (user_id, name, pts) VALUES (?,?,?)
         ON CONFLICT(user_id) DO UPDATE SET pts = pts + excluded.pts, name = excluded.name`
      ).run(ws.user.id, ws.user.name, price);
      const coins = db.prepare("SELECT coins FROM users WHERE id = ?").get(ws.user.id).coins;
      ws.send(JSON.stringify({ type: "coins", coins }));
      const msg = { type: "gift", user: ws.user.name, emoji: m.emoji, text: "enviou " + m.emoji + " para " + room.host_name, ts: Date.now() };
      remember(roomId, msg);
      broadcast(roomId, msg);
    }
  });
  ws.on("close", () => broadcast(roomId, { type: "viewers", n: online(roomId) }));
});

server.listen(process.env.PORT || 3000, () => console.log("servidor no ar"));

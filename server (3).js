// ═══════════════════════════════════════════════════════════════
//  Chess Artist — Own Email Server
//  Node.js + Express + Nodemailer
//  Works for BOTH .exe (Electron) and .apk (Android/Web)
//  Deploy FREE on: Railway / Render / Cyclic / VPS
// ═══════════════════════════════════════════════════════════════

const express    = require('express');
const nodemailer = require('nodemailer');
const crypto     = require('crypto');
const cors       = require('cors');

const app = express();
app.use(express.json({ limit: '10kb' })); // limit request size
app.use(cors());

// ── SECURITY HEADERS ──────────────────────────────────────────
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

// ── RATE LIMITING — prevents spam attacks ─────────────────────
const rateLimits = new Map();
function rateLimit(ip, action, maxPerMinute){
  const key = ip + ':' + action;
  const now = Date.now();
  const record = rateLimits.get(key) || { count:0, start:now };
  if(now - record.start > 60000){ record.count=0; record.start=now; }
  record.count++;
  rateLimits.set(key, record);
  return record.count > maxPerMinute;
}

// Clean up rate limit map every 5 minutes
setInterval(()=>{
  const now = Date.now();
  for(const [key,val] of rateLimits){
    if(now - val.start > 60000) rateLimits.delete(key);
  }
}, 300000);

// ════════════════════════════════════════════════════════════════
//  YOUR CONFIG — fill these in
// ════════════════════════════════════════════════════════════════
const CONFIG = {
  // ⚠ DO NOT hardcode credentials here
  // Add ALL of these on Render → Environment Variables:
  //   EMAIL         = a58df0001@smtp-brevo.com
  //   PASSWORD      = DydYJL394pHhq67C
  //   SENDER_EMAIL  = vadsplaybeyond@gmail.com
  //   SECRET        = (any long random string you make up)
  email:        process.env.EMAIL        || '',
  password:     process.env.PASSWORD     || '',
  sender_email: process.env.SENDER_EMAIL || 'vadsplaybeyond@gmail.com',
  secret:       process.env.SECRET       || '',
  port:         process.env.PORT         || 3000,
};

// Safety check — warn if credentials missing
if(!CONFIG.email || !CONFIG.password || !CONFIG.secret){
  console.warn('⚠ WARNING: Missing environment variables — check Render settings');
}

// ════════════════════════════════════════════════════════════════
//  CHATBOT AI API KEYS
//  Add these as environment variables on Railway
//  Leave blank if you don't have that API key
// ════════════════════════════════════════════════════════════════
const AI_KEYS = {
  openai:    process.env.OPENAI_KEY    || '',  // platform.openai.com
  gemini:    process.env.GEMINI_KEY    || '',  // aistudio.google.com  (free)
  grok:      process.env.GROK_KEY      || '',  // console.x.ai         (free tier)
  deepseek:  process.env.DEEPSEEK_KEY  || '',  // platform.deepseek.com (very cheap)
  anthropic: process.env.ANTHROPIC_KEY || '',  // console.anthropic.com
  meta:      process.env.META_KEY      || '',  // llama-api.com
};

// Which engine name maps to which chatbot API
const CHATBOT_MAP = {
  'ChatGPT':   'openai',
  'Gemini':    'gemini',
  'Grok':      'grok',
  'DeepSeek':  'deepseek',
  'Claude 3.5':'anthropic',
  'Meta AI':   'meta',
};

// ════════════════════════════════════════════════════════════════
//  IN-MEMORY STORES
//  For production: replace with a database (SQLite / MongoDB)
// ════════════════════════════════════════════════════════════════
const otpStore      = new Map(); // email → { otp, expiry, attempts }
const paidUsers     = new Map(); // email → { code, used, date }
const verifiedUsers = new Set(); // emails that completed OTP

// ════════════════════════════════════════════════════════════════
//  NODEMAILER — uses Brevo SMTP
//  Free 300 emails/day — NO Gmail App Password, NO 2-Step needed
// ════════════════════════════════════════════════════════════════
const transporter = nodemailer.createTransport({
  host:   'smtp-relay.brevo.com',
  port:   587,
  secure: false,
  auth: {
    user: CONFIG.email,    // Brevo login: a58df0001@smtp-brevo.com
    pass: CONFIG.password  // Brevo password: DydYJL394pHhq67C
  },
});

// Verify connection on startup
transporter.verify((err) => {
  if (err) console.error('❌ Email connection failed:', err.message);
  else     console.log('✅ Email server connected — sending from', CONFIG.email);
});

// ════════════════════════════════════════════════════════════════
//  HELPERS
// ════════════════════════════════════════════════════════════════

function generateOtp() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function getIndiaHour() {
  const now   = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
  const istMs = utcMs + (5.5 * 3600000);
  return new Date(istMs).getHours();
}

function generateProCode(userNum) {
  const hour = getIndiaHour();
  return userNum + hour + 3214;
}

function hashEmail(email) {
  // Same formula as the chess game — deterministic 6-digit number from email
  let hash = 0;
  const e  = email.trim().toLowerCase();
  for (let i = 0; i < e.length; i++) {
    hash = ((hash << 5) - hash) + e.charCodeAt(i);
    hash |= 0;
  }
  return (Math.abs(hash) % 900000) + 100000;
}

// Beautiful HTML email template
function emailTemplate(title, content, code = null) {
  return `
<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"/>
<style>
  body{margin:0;background:#03030a;font-family:'Segoe UI',Arial,sans-serif}
  .wrap{max-width:520px;margin:40px auto;background:#08081a;border:1px solid rgba(0,245,255,.2);overflow:hidden}
  .hdr{background:linear-gradient(135deg,#0a0a20,#050515);padding:32px;text-align:center;border-bottom:1px solid rgba(0,245,255,.15)}
  .logo{font-size:36px;margin-bottom:8px}
  .title{color:#00f5ff;font-size:22px;letter-spacing:3px;text-transform:uppercase;font-weight:700}
  .sub{color:rgba(180,220,230,.5);font-size:11px;letter-spacing:2px;margin-top:4px}
  .body{padding:32px}
  .msg{color:rgba(200,230,240,.8);font-size:14px;line-height:1.9;margin-bottom:24px}
  .code-box{background:#03030a;border:2px solid #00f5ff;padding:20px;text-align:center;margin:24px 0;border-radius:2px}
  .code{font-size:42px;font-weight:700;color:#00f5ff;letter-spacing:12px;font-family:'Courier New',monospace}
  .expire{color:rgba(180,220,230,.4);font-size:11px;margin-top:8px;letter-spacing:1px}
  .warn{background:rgba(255,190,11,.06);border-left:3px solid #ffbe0b;padding:12px 16px;color:rgba(255,210,100,.7);font-size:12px;line-height:1.7;margin-top:16px}
  .ftr{background:#04040e;padding:16px 32px;text-align:center;border-top:1px solid rgba(0,245,255,.08)}
  .ftr-txt{color:rgba(180,220,230,.3);font-size:10px;letter-spacing:1px}
  .gold{color:#ffbe0b}
</style>
</head>
<body>
<div class="wrap">
  <div class="hdr">
    <div class="logo">♟</div>
    <div class="title">Chess Artist</div>
    <div class="sub">by Samarth Deshmukh</div>
  </div>
  <div class="body">
    <div class="msg">${content}</div>
    ${code ? `
    <div class="code-box">
      <div class="code">${code}</div>
      <div class="expire">Expires in 5 minutes · Do not share</div>
    </div>` : ''}
    <div class="warn">⚠ If you did not request this, ignore this email. Your account is safe.</div>
  </div>
  <div class="ftr">
    <div class="ftr-txt">© Chess Artist · <span class="gold">by Samarth Deshmukh</span></div>
  </div>
</div>
</body>
</html>`;
}

async function sendMail(to, subject, html) {
  return transporter.sendMail({
    from: `"VADS Play Beyond" <${CONFIG.sender_email}>`,
    to, subject, html,
  });
}

// ════════════════════════════════════════════════════════════════
//  ROUTES
// ════════════════════════════════════════════════════════════════

// Health check
app.get('/', (req, res) => {
  res.json({ status: 'Chess Artist Email Server running ✅', time: new Date().toISOString() });
});

// ── 1. SEND OTP ───────────────────────────────────────────────
// Called by chess game when user clicks "Send Verification Code"
app.post('/api/send-otp', async (req, res) => {
  const { email } = req.body;
  if (!email || !email.includes('@')) return res.status(400).json({ error: 'Invalid email' });

  // Rate limit — max 3 OTP requests per hour per email
  const existing = otpStore.get(email);
  if (existing && existing.attempts >= 3 && Date.now() < existing.expiry + 3600000) {
    return res.status(429).json({ error: 'Too many requests. Try again in 1 hour.' });
  }

  const otp = generateOtp();
  otpStore.set(email, {
    otp,
    expiry:   Date.now() + 5 * 60 * 1000, // 5 minutes
    attempts: (existing?.attempts || 0) + 1,
  });

  try {
    await sendMail(
      email,
      'Your Chess Artist Verification Code',
      emailTemplate(
        'Verify Your Email',
        `Hello!<br><br>Use the code below to verify your Chess Artist account.<br>This code expires in <strong>5 minutes</strong>.`,
        otp
      )
    );
    console.log(`✅ OTP sent to ${email}`);
    res.json({ success: true });
  } catch (err) {
    console.error('❌ OTP send failed:', err.message);
    res.status(500).json({ error: 'Failed to send email' });
  }
});

// ── 2. VERIFY OTP ─────────────────────────────────────────────
// Called by chess game when user enters the 6-digit code
app.post('/api/verify-otp', (req, res) => {
  const { email, otp } = req.body;
  const record = otpStore.get(email);

  if (!record)                      return res.status(400).json({ status: 'not_found' });
  if (Date.now() > record.expiry)   return res.status(400).json({ status: 'expired' });
  if (record.otp !== String(otp))   return res.status(400).json({ status: 'wrong' });

  // ✅ Correct — mark as verified
  verifiedUsers.add(email.toLowerCase());
  otpStore.delete(email);
  console.log(`✅ Email verified: ${email}`);
  res.json({ success: true, status: 'verified' });
});

// ── 3. REGISTER PAYMENT (called by Admin tool) ────────────────
// When you generate a Pro code, admin tool calls this
// It saves: email + code + date in memory (or database)
app.post('/api/register-payment', (req, res) => {
  // Simple admin auth — pass secret key in header
  const adminKey = req.headers['x-admin-key'];
  if (adminKey !== CONFIG.secret) return res.status(401).json({ error: 'Unauthorized' });

  const { email, code } = req.body;
  if (!email || !code) return res.status(400).json({ error: 'Missing email or code' });

  paidUsers.set(email.toLowerCase(), {
    code:  String(code),
    used:  false,
    date:  new Date().toISOString(),
  });

  console.log(`💳 Payment registered: ${email} → code ${code}`);
  res.json({ success: true });
});

// ── 4. VERIFY PAYMENT CODE (called by chess game) ─────────────
// When user pastes their unlock code, game asks this endpoint
app.post('/api/verify-payment', (req, res) => {
  const { email, code } = req.body;
  if (!email || !code) return res.status(400).json({ status: 'invalid' });

  const record = paidUsers.get(email.toLowerCase());

  if (!record) {
    return res.json({ status: 'not_found' }); // never paid
  }
  if (record.used) {
    return res.json({ status: 'already_used' }); // code reused
  }
  if (record.code !== String(code)) {
    return res.json({ status: 'wrong_code' }); // wrong code
  }

  // ✅ Payment confirmed — mark code as used
  record.used = true;
  console.log(`🎉 Pro unlocked for: ${email}`);
  res.json({ status: 'ok', message: 'Payment verified' });
});

// ── 5. SEND PRO CODE EMAIL (called by Admin tool) ─────────────
app.post('/api/send-pro-code', async (req, res) => {
  const adminKey = req.headers['x-admin-key'];
  if (adminKey !== CONFIG.secret) return res.status(401).json({ error: 'Unauthorized' });

  const { email, code, expiry_hour } = req.body;

  try {
    await sendMail(
      email,
      'Your Chess Artist Pro Unlock Code',
      emailTemplate(
        'Pro Unlock Code',
        `Thank you for subscribing to <strong style="color:#ffbe0b">Chess Artist Pro</strong>!<br><br>
         Use the code below to unlock all 60+ AI engines.<br>
         Open Chess Artist → click <strong>Upgrade to Pro</strong> → paste this code → click Activate.<br><br>
         <span style="color:rgba(180,220,230,.5);font-size:12px">
           ⚠ This code expires at <strong>${expiry_hour}:00 IST</strong> today only.
         </span>`,
        code
      )
    );
    console.log(`✅ Pro code ${code} sent to ${email}`);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to send email' });
  }
});

// ── 6. CHECK PRO STATUS ───────────────────────────────────────
// Game calls this on startup to check if user is still Pro
app.get('/api/pro-status', (req, res) => {
  const email = req.query.email?.toLowerCase();
  if (!email) return res.status(400).json({ pro: false });
  const record = paidUsers.get(email);
  res.json({ pro: !!record && record.used });
});

// ════════════════════════════════════════════════════════════════
//  REAL CHESS AI — Stockfish via stockfish.js (WASM)
//  Free, runs entirely on the server, no external API needed
//  Supports all engines — strength controlled by skill level
// ════════════════════════════════════════════════════════════════

// Stockfish skill levels mapped to Elo ratings
// Stockfish skill 0 = ~1350 Elo, skill 20 = ~3640 Elo
// ════════════════════════════════════════════════════════════════
//  ELO → STOCKFISH STRENGTH MAPPING
//  Each engine gets exact Stockfish skill + depth for their Elo
//  Skill 0 = ~1350 Elo, Skill 20 = ~3640 Elo (max)
// ════════════════════════════════════════════════════════════════

// Precise engine Elo → Stockfish Skill Level (0-20)
function eloToSkill(elo){
  // Exact mapping so each engine feels different
  if(elo >= 3700) return 20;   // AlphaZero, MuZero — absolute max
  if(elo >= 3600) return 20;   // Stockfish, Leela — max skill
  if(elo >= 3500) return 19;
  if(elo >= 3200) return 18;   // Ethereal, Ivanhoe
  if(elo >= 3100) return 17;   // Seer, Berserk, Xiphos
  if(elo >= 3000) return 16;   // Komodo, Houdini, Shredder, Zappa, Fire
  if(elo >= 2950) return 15;   // Rebel
  if(elo >= 2900) return 14;   // Deep Blue, Laser, Crafty, Hiarcs, Gull, Wasp, Igel
  if(elo >= 2850) return 13;
  if(elo >= 2800) return 12;   // Junior, Hannibal, Chess Genius, The King, Texel, Equinox
  if(elo >= 2750) return 11;   // Toga II, Minic, Stash, Booot
  if(elo >= 2700) return 10;   // Naum, Fruit, Chiron, Arasan, Protector, Bouquet
  if(elo >= 2600) return 9;    // Spark, Velvet, Counter
  if(elo >= 2500) return 8;    // SlowChess, Koivisto
  if(elo >= 2400) return 7;    // Giraffe, Claude 3.5
  if(elo >= 2300) return 6;
  if(elo >= 2200) return 5;    // DeepSeek, Grok
  if(elo >= 2100) return 4;    // Gemini
  if(elo >= 2050) return 3;    // Meta AI
  if(elo >= 2000) return 2;    // ChatGPT
  if(elo >= 1800) return 1;
  return 0;
}

// Elo → search depth (how many moves ahead Stockfish looks)
function eloToDepth(elo){
  if(elo >= 3600) return 22;   // Stockfish, AlphaZero — deepest
  if(elo >= 3200) return 20;
  if(elo >= 3000) return 18;
  if(elo >= 2800) return 15;
  if(elo >= 2600) return 12;
  if(elo >= 2400) return 10;
  if(elo >= 2200) return 8;
  if(elo >= 2000) return 6;
  if(elo >= 1800) return 5;
  return 4;
}

// Optional: add small random noise to make each engine unique
// even when running same Stockfish strength
function eloToNoise(elo){
  // Weaker engines make more mistakes
  if(elo >= 3500) return 0;    // Perfect play
  if(elo >= 3000) return 1;    // Tiny mistakes
  if(elo >= 2500) return 2;
  if(elo >= 2000) return 4;    // Some blunders
  if(elo >= 1800) return 6;
  return 8;                     // Frequent mistakes
}

// ════════════════════════════════════════════════════════════════
//  CHATBOT AI MOVE FUNCTIONS
//  Each function asks a real AI chatbot to play a chess move
// ════════════════════════════════════════════════════════════════

function buildChessPrompt(fen, engineName, history) {
  const historyText = history && history.length
    ? `\nMoves so far: ${history.slice(-10).join(', ')}`
    : '';
  return `You are ${engineName}, a chess engine. You are playing a chess game.

Current position (FEN): ${fen}${historyText}

Rules:
- Reply with ONLY your move in UCI format (e.g. e2e4 or g1f3 or e7e8q for promotion)
- No explanation, no text, ONLY the move
- The move must be legal in the given position
- If promoting a pawn, add the piece letter: q=queen r=rook b=bishop n=knight

Your move:`;
}

// ── OpenAI (ChatGPT) ─────────────────────────────────────────
async function chatgptMove(fen, history) {
  if(!AI_KEYS.openai) throw new Error('No OpenAI key');
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type':'application/json', 'Authorization':'Bearer '+AI_KEYS.openai },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      max_tokens: 10,
      temperature: 0.3,
      messages: [
        { role:'system', content:'You are a chess engine. Reply with ONLY a UCI move like e2e4. Nothing else.' },
        { role:'user',   content: buildChessPrompt(fen, 'ChatGPT', history) }
      ]
    })
  });
  const d = await res.json();
  return d.choices?.[0]?.message?.content?.trim().toLowerCase().replace(/[^a-h1-8qrbn]/g,'');
}

// ── Google Gemini ─────────────────────────────────────────────
async function geminiMove(fen, history) {
  if(!AI_KEYS.gemini) throw new Error('No Gemini key');
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${AI_KEYS.gemini}`,
    {
      method: 'POST',
      headers: { 'Content-Type':'application/json' },
      body: JSON.stringify({
        contents:[{ parts:[{ text: buildChessPrompt(fen,'Gemini',history) }] }],
        generationConfig:{ maxOutputTokens:10, temperature:0.3 }
      })
    }
  );
  const d = await res.json();
  return d.candidates?.[0]?.content?.parts?.[0]?.text?.trim().toLowerCase().replace(/[^a-h1-8qrbn]/g,'');
}

// ── xAI Grok ─────────────────────────────────────────────────
async function grokMove(fen, history) {
  if(!AI_KEYS.grok) throw new Error('No Grok key');
  const res = await fetch('https://api.x.ai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type':'application/json', 'Authorization':'Bearer '+AI_KEYS.grok },
    body: JSON.stringify({
      model: 'grok-beta',
      max_tokens: 10,
      temperature: 0.2,
      messages: [
        { role:'system', content:'You are a chess engine. Reply ONLY with UCI move like e2e4.' },
        { role:'user',   content: buildChessPrompt(fen,'Grok',history) }
      ]
    })
  });
  const d = await res.json();
  return d.choices?.[0]?.message?.content?.trim().toLowerCase().replace(/[^a-h1-8qrbn]/g,'');
}

// ── DeepSeek ─────────────────────────────────────────────────
async function deepseekMove(fen, history) {
  if(!AI_KEYS.deepseek) throw new Error('No DeepSeek key');
  const res = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type':'application/json', 'Authorization':'Bearer '+AI_KEYS.deepseek },
    body: JSON.stringify({
      model: 'deepseek-chat',
      max_tokens: 10,
      temperature: 0.2,
      messages: [
        { role:'system', content:'You are a chess engine. Reply ONLY with UCI move like e2e4.' },
        { role:'user',   content: buildChessPrompt(fen,'DeepSeek',history) }
      ]
    })
  });
  const d = await res.json();
  return d.choices?.[0]?.message?.content?.trim().toLowerCase().replace(/[^a-h1-8qrbn]/g,'');
}

// ── Anthropic Claude ─────────────────────────────────────────
async function claudeMove(fen, history) {
  if(!AI_KEYS.anthropic) throw new Error('No Anthropic key');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type':'application/json',
      'x-api-key': AI_KEYS.anthropic,
      'anthropic-version':'2023-06-01'
    },
    body: JSON.stringify({
      model: 'claude-3-haiku-20240307',
      max_tokens: 10,
      messages: [{ role:'user', content: buildChessPrompt(fen,'Claude',history) }]
    })
  });
  const d = await res.json();
  return d.content?.[0]?.text?.trim().toLowerCase().replace(/[^a-h1-8qrbn]/g,'');
}

// ── Meta AI (Llama) ──────────────────────────────────────────
async function metaMove(fen, history) {
  if(!AI_KEYS.meta) throw new Error('No Meta key');
  const res = await fetch('https://api.llama-api.com/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type':'application/json', 'Authorization':'Bearer '+AI_KEYS.meta },
    body: JSON.stringify({
      model: 'llama3.1-70b',
      max_tokens: 10,
      temperature: 0.2,
      messages: [
        { role:'system', content:'You are a chess engine. Reply ONLY with UCI move like e2e4.' },
        { role:'user',   content: buildChessPrompt(fen,'Meta AI',history) }
      ]
    })
  });
  const d = await res.json();
  return d.choices?.[0]?.message?.content?.trim().toLowerCase().replace(/[^a-h1-8qrbn]/g,'');
}

// ── ROUTE CHATBOT MOVE ────────────────────────────────────────
async function getChatbotMove(engineName, fen, history) {
  const provider = CHATBOT_MAP[engineName];
  switch(provider) {
    case 'openai':    return await chatgptMove(fen, history);
    case 'gemini':    return await geminiMove(fen, history);
    case 'grok':      return await grokMove(fen, history);
    case 'deepseek':  return await deepseekMove(fen, history);
    case 'anthropic': return await claudeMove(fen, history);
    case 'meta':      return await metaMove(fen, history);
    default: throw new Error(`Unknown chatbot: ${engineName}`);
  }
}

// ── STOCKFISH HELPER — runs as child process ─────────────────
const { spawn } = require('child_process');
const path = require('path');

function askStockfish(fen, skill, depth) {
  return new Promise((resolve, reject) => {
    // stockfish npm package includes the binary
    const sfPath = path.join(
      require.resolve('stockfish').replace('/src/stockfish.js',''),
      'stockfish'
    );

    const sf = spawn(sfPath, [], { stdio: ['pipe','pipe','pipe'] });
    let output = '';
    const timer = setTimeout(() => {
      sf.kill();
      reject(new Error('Stockfish timeout'));
    }, 12000);

    sf.stdout.on('data', chunk => {
      output += chunk.toString();
      if(output.includes('bestmove')){
        clearTimeout(timer);
        const match = output.match(/bestmove\s+(\S+)/);
        sf.kill();
        if(match) resolve(match[1]);
        else reject(new Error('No move found'));
      }
    });

    sf.stderr.on('data', () => {});
    sf.on('error', err => { clearTimeout(timer); reject(err); });

    // Send commands
    sf.stdin.write('uci\n');
    sf.stdin.write(`setoption name Skill Level value ${skill}\n`);
    sf.stdin.write('isready\n');
    sf.stdin.write(`position fen ${fen}\n`);
    sf.stdin.write(`go depth ${depth}\n`);
  });
}

// ── GET BEST MOVE — routes to right engine ───────────────────
// Chatbots (ChatGPT, Gemini, Grok etc.) → their real APIs
// Chess engines (Deep Blue, Stockfish etc.) → real Stockfish
app.post('/api/ai-move', async (req, res) => {
  const { fen, elo, depth, engine_name, history } = req.body;
  if(!fen) return res.status(400).json({ error: 'FEN required' });

  const isChatbot = engine_name && CHATBOT_MAP[engine_name];

  // ── CHATBOT ENGINES: ask real AI API ─────────────────────
  if(isChatbot){
    try{
      const move = await getChatbotMove(engine_name, fen, history||[]);
      if(move && move.length >= 4){
        console.log(`🤖 ${engine_name} move: ${move}`);
        return res.json({ move, engine: engine_name, type:'chatbot' });
      }
      throw new Error('Invalid move from chatbot');
    } catch(err){
      console.error(`${engine_name} API error:`, err.message);
      // Fallback to Stockfish at chatbot's Elo level
      console.log(`→ Falling back to Stockfish for ${engine_name}`);
    }
  }

  // ── CHESS ENGINES: use real Stockfish ────────────────────
  const skill    = eloToSkill(elo || 2000);
  const maxDepth = depth || eloToDepth(elo || 2000);

  try {
    const noise = eloToNoise(elo || 2000);
    let move = await askStockfish(fen, skill, maxDepth);

    // For weaker engines: occasionally pick a slightly worse move
    // This makes 1800 Elo engines actually play like 1800 Elo
    if(noise > 0 && Math.random() * 20 < noise){
      const fallbackMove = await askStockfish(fen, Math.max(0, skill-3), Math.max(3, maxDepth-4));
      if(fallbackMove && fallbackMove !== '(none)') move = fallbackMove;
    }

    console.log(`♟ ${engine_name||'Stockfish'} (elo=${elo} skill=${skill} depth=${maxDepth}) → ${move}`);
    res.json({ move, skill, depth: maxDepth, engine: engine_name||'Stockfish', type:'stockfish' });
  } catch(err) {
    console.error('Stockfish error:', err.message);
    res.status(500).json({ error: 'engine_unavailable', fallback: true });
  }
});

// ════════════════════════════════════════════════════════════════
//  START SERVER
// ════════════════════════════════════════════════════════════════
app.listen(CONFIG.port, () => {
  console.log(`\n♟  Chess Artist Email Server`);
  console.log(`   Running on port ${CONFIG.port}`);
  console.log(`   Email: ${CONFIG.email}`);
  console.log(`   Endpoints ready:\n`);
  console.log(`   POST /api/send-otp`);
  console.log(`   POST /api/verify-otp`);
  console.log(`   POST /api/register-payment  [admin]`);
  console.log(`   POST /api/send-pro-code     [admin]`);
  console.log(`   POST /api/verify-payment`);
  console.log(`   GET  /api/pro-status\n`);
});

// Servidor relay do multiplayer do Super Brutal.
// Faz só três coisas: cria salas com código de 4 letras, coloca até 8 jogadores em cada uma
// e repassa as mensagens entre eles. Não guarda nada em disco.
const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const MAX_PLAYERS = 8;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem letras que se confundem (I, O, 0, 1)
const MAX_MSG_PER_SEC = 80;

const MAPS = ['guerra', 'escola', 'metro'];   // mapas aceitos (o jogo escolhe qual usar)
const rooms = new Map(); // código -> { players: Map(id -> { ws, name }) }

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  if (req.url === '/status') {   // diagnóstico: abra no navegador (só contagens, sem códigos de sala)
    let players = 0;
    for (const r of rooms.values()) players += r.players.size;
    res.end(`Super Brutal relay: ok\nsalas: ${rooms.size}\njogadores em salas: ${players}\nconexões abertas: ${wss.clients.size}\n`);
    return;
  }
  res.end('Super Brutal relay: ok\n');
});
const wss = new WebSocketServer({ server, maxPayload: 4096 });

function send(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}

function newCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    if (!rooms.has(c)) return c;
  }
}

function cleanName(n) {
  n = String(n || 'Jogador').replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 12);
  return n || 'Jogador';
}

function playersOf(room) {
  return [...room.players.entries()].map(([id, p]) => ({ id, name: p.name }));
}

function broadcast(room, obj, exceptId) {
  for (const [id, p] of room.players) if (id !== exceptId) send(p.ws, obj);
}

function leave(ws) {
  const room = rooms.get(ws.roomCode);
  if (!room) return;
  room.players.delete(ws.pid);
  if (room.players.size === 0) rooms.delete(ws.roomCode);
  else broadcast(room, { t: 'peer_left', id: ws.pid });
  ws.roomCode = null;
}

wss.on('connection', (ws) => {
  console.log('conexão aberta (' + wss.clients.size + ' no total)');
  ws.isAlive = true;
  ws.roomCode = null;
  ws.pid = 0;
  let count = 0;
  const tick = setInterval(() => { count = 0; }, 1000);

  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (data) => {
    if (++count > MAX_MSG_PER_SEC) return;
    let m;
    try { m = JSON.parse(data.toString()); } catch { return; }
    if (!m || typeof m !== 'object') return;

    if (m.t === 'create' && !ws.roomCode) {
      const code = newCode();
      const room = { players: new Map(), map: MAPS.includes(m.map) ? m.map : MAPS[0] };
      rooms.set(code, room);
      ws.roomCode = code;
      ws.pid = 1;
      room.players.set(1, { ws, name: cleanName(m.name) });
      console.log('sala criada', code, room.map);
      send(ws, { t: 'room', code, id: 1, map: room.map, players: playersOf(room) });
    } else if (m.t === 'join' && !ws.roomCode) {
      const code = String(m.code || '').toUpperCase();
      const room = rooms.get(code);
      console.log('entrar', code, room ? 'ok' : 'sala não encontrada');
      if (!room) return send(ws, { t: 'error', msg: 'Sala não encontrada.' });
      if (room.players.size >= MAX_PLAYERS) return send(ws, { t: 'error', msg: 'Sala cheia (máximo 8).' });
      let id = 1;
      while (room.players.has(id)) id++;
      ws.roomCode = code;
      ws.pid = id;
      const name = cleanName(m.name);
      room.players.set(id, { ws, name });
      send(ws, { t: 'room', code, id, map: room.map, players: playersOf(room) });
      broadcast(room, { t: 'peer_join', id, name }, id);
    } else if (m.t === 's' && ws.roomCode) {
      const room = rooms.get(ws.roomCode);
      if (room) broadcast(room, { t: 's', from: ws.pid, d: m.d }, ws.pid);
    } else if (m.t === 'e' && ws.roomCode) {
      const room = rooms.get(ws.roomCode);
      if (!room) return;
      const msg = { t: 'e', from: ws.pid, d: m.d };
      const to = Number(m.to) || 0;
      if (to === 0) broadcast(room, msg, ws.pid);
      else if (room.players.has(to)) send(room.players.get(to).ws, msg);
    }
    // 'ping' só mantém a conexão acordada
  });

  ws.on('close', () => { clearInterval(tick); leave(ws); });
  ws.on('error', () => {});
});

// derruba conexões mortas
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

server.listen(PORT, () => console.log('Relay ouvindo na porta ' + PORT));

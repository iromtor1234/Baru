const http = require('http');
const crypto = require('crypto');

const PORT = process.env.PORT || 8080;
const FEATURES = require('./features');

const devices = new Map();
const events = [];
const commands = [];
let cmdSeq = 1;
const deviceSockets = new Map();
const dashboards = new Set();

function broadcast(obj) {
  const s = JSON.stringify(obj);
  for (const sock of dashboards) sendText(sock, s);
}

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
function acceptKey(key) {
  return crypto.createHash('sha1').update(key + GUID).digest('base64');
}

function sendText(sock, text) {
  if (sock.destroyed) return;
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) header = Buffer.from([0x81, len]);
  else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81; header[1] = 126; header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81; header[1] = 127;
    header.writeUInt32BE(0, 2); header.writeUInt32BE(len, 6);
  }
  sock.write(Buffer.concat([header, payload]));
}

function handleUpgrade(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) return socket.destroy();
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + acceptKey(key) + '\r\n\r\n');

  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/device') {
    const id = url.searchParams.get('id');
    if (!id) return socket.destroy();
    deviceSockets.set(id, socket);
    console.log('[device connected]', id.slice(0, 8));
    for (const c of commands) {
      if (c.device_id === id && c.status === 'queued')
        sendText(socket, JSON.stringify({ type:'command', id:c.id, cmd:c.cmd, args:c.args }));
    }
    readFrames(socket,
      text => onDeviceMessage(id, socket, text),
      () => { if (deviceSockets.get(id) === socket) {
        deviceSockets.delete(id); console.log('[device gone]', id.slice(0, 8)); } });
  } else if (url.pathname === '/live') {
    dashboards.add(socket);
    sendText(socket, JSON.stringify({ type:'hello', ts: Date.now() }));
    readFrames(socket, () => {}, () => dashboards.delete(socket));
  } else socket.destroy();
}

function readFrames(sock, onText, onClose) {
  let buf = Buffer.alloc(0);
  sock.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const b0 = buf[0], b1 = buf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = buf.readUInt32BE(6); off = 10; }
      const maskOff = off;
      if (masked) off += 4;
      if (buf.length < off + len) return;
      let payload = buf.slice(off, off + len);
      if (masked) {
        const mask = buf.slice(maskOff, maskOff + 4);
        const p = Buffer.alloc(len);
        for (let i = 0; i < len; i++) p[i] = payload[i] ^ mask[i % 4];
        payload = p;
      }
      buf = buf.slice(off + len);
      if (opcode === 0x1) onText(payload.toString('utf8'));
      else if (opcode === 0x8) { sock.end(); onClose(); return; }
      else if (opcode === 0x9) sock.write(Buffer.from([0x8a, 0x00]));
    }
  });
  sock.on('close', onClose);
  sock.on('error', onClose);
}

function onDeviceMessage(id, socket, text) {
  let m; try { m = JSON.parse(text); } catch { return; }
  if (m.type === 'ack') {
    const c = commands.find(x => x.id === m.id);
    if (c) { c.status = m.status || 'done'; c.acked_at = Date.now(); }
    broadcast({ type:'command_ack', id:m.id, status:m.status, ts:Date.now() });
  }
}

function readJson(req, res, cb) {
  let b = '';
  req.on('data', c => b += c);
  req.on('end', () => {
    try { cb(JSON.parse(b || '{}')); }
    catch { res.writeHead(400); res.end('bad json'); }
  });
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  const url = new URL(req.url, 'http://x');

  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
    res.writeHead(200, { 'Content-Type':'text/plain' });
    return res.end('bridge up');
  }
  if (req.method === 'GET' && url.pathname === '/api/features') {
    res.writeHead(200, { 'Content-Type':'application/json' });
    return res.end(JSON.stringify(FEATURES));
  }
  if (req.method === 'GET' && url.pathname === '/api/devices') {
    res.writeHead(200, { 'Content-Type':'application/json' });
    return res.end(JSON.stringify([...devices.values()].sort((a,b)=>b.last_seen-a.last_seen)));
  }
  if (req.method === 'GET' && url.pathname === '/api/events') {
    res.writeHead(200, { 'Content-Type':'application/json' });
    return res.end(JSON.stringify(events.slice(-200).reverse()));
  }
  if (req.method === 'GET' && url.pathname.startsWith('/api/commands/')) {
    const id = url.pathname.split('/').pop();
    res.writeHead(200, { 'Content-Type':'application/json' });
    return res.end(JSON.stringify(commands.filter(c => c.device_id === id).slice().reverse()));
  }
  if (req.method === 'POST' && url.pathname === '/api/register') {
    return readJson(req, res, body => {
      const { id, model, android } = body;
      if (!id) { res.writeHead(400); return res.end('id required'); }
      devices.set(id, { id, model, android, last_seen: Date.now() });
      broadcast({ type:'device', id, model, android, ts:Date.now() });
      res.writeHead(200, { 'Content-Type':'application/json' });
      res.end(JSON.stringify({ ok:true }));
    });
  }
  if (req.method === 'POST' && url.pathname === '/api/event') {
    return readJson(req, res, body => {
      const { device_id, type, payload } = body;
      if (device_id) {
        const d = devices.get(device_id);
        if (d) d.last_seen = Date.now();
        else devices.set(device_id, { id:device_id, model:'unknown', android:'?', last_seen:Date.now() });
      }
      const ev = { device_id, event_type: type, payload, ts: Date.now() };
      events.push(ev);
      if (events.length > 500) events.shift();
      broadcast({ type:'event', ...ev });
      res.writeHead(200, { 'Content-Type':'application/json' });
      res.end(JSON.stringify({ ok:true }));
    });
  }
  if (req.method === 'POST' && url.pathname === '/api/location') {
    return readJson(req, res, body => {
      const ev = { device_id: body.device_id, event_type:'location',
                   payload:{ lat:body.lat, lon:body.lon, acc:body.acc }, ts:Date.now() };
      events.push(ev);
      broadcast({ type:'event', ...ev });
      res.writeHead(200, { 'Content-Type':'application/json' });
      res.end(JSON.stringify({ ok:true }));
    });
  }
  if (req.method === 'POST' && url.pathname === '/api/command') {
    return readJson(req, res, body => {
      const { device_id, cmd, args } = body;
      if (!device_id || !cmd) { res.writeHead(400); return res.end('bad request'); }
      const id = cmdSeq++;
      const c = { id, device_id, cmd, args: args || {}, status:'queued', created_at: Date.now() };
      commands.push(c);
      const sock = deviceSockets.get(device_id);
      if (sock) {
        sendText(sock, JSON.stringify({ type:'command', id, cmd, args: c.args }));
        c.status = 'sent';
      }
      broadcast({ type:'command_queued', id, device_id, cmd, args:c.args, ts:Date.now() });
      res.writeHead(200, { 'Content-Type':'application/json' });
      res.end(JSON.stringify({ ok:true, id }));
    });
  }
  res.writeHead(404); res.end('not found');
});

server.on('upgrade', handleUpgrade);
server.listen(PORT, () => console.log('control panel → listening on ' + PORT));
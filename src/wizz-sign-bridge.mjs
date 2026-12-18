#!/usr/bin/env node
/**
 * The Wizz Computers Localhost Signature Bridge (Zero Dependencies)
 * Connects Phone Signature Pad <-> Ticket Studio <-> Wizz Ticket Helper v3.0
 *
 * Run (auto-defaults to port 8787 for tunnel workflows):
 *   node wizz-sign-bridge.mjs
 *
 * Optional overrides:
 *   node wizz-sign-bridge.mjs --port=8787
 *   PORT=8787 node wizz-sign-bridge.mjs
 *   node wizz-sign-bridge.mjs --prompt   (re-enable interactive port prompt)
 */

import http from 'node:http';
import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import os from 'node:os';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const DEFAULT_PORT = 8787;
const BRIDGE_VERSION_MARKER = 'WIZZ_BRIDGE_QR_V17';
const MAX_CONNECTED_DEVICES = 2;
const BRIDGE_DIR = path.dirname(fileURLToPath(import.meta.url));
const WIZZMAIL_CONFIG_PATH = path.join(os.homedir(), '.wizzmail.json');
let activeRecordsStorePath = process.env.WIZZ_RECORDS_FILE
  ? path.resolve(String(process.env.WIZZ_RECORDS_FILE))
  : path.join(BRIDGE_DIR, 'wizz-records.json');

const VALID_SLOTS = new Set([
  'customer',
  'personnel',
]);

const HTTP_PEER_TTL_MS = 15000;

const MAX_TICKET_DISCLAIMERS = 25;
const MAX_DISCLAIMER_POINTS = 20;

let currentTicket = null;
let disclaimerAcceptance = null;
const signatures = new Map();
let lastRetrySlot = null;
let lastRetryAt = null;
const wsClients = new Map(); // socket -> peer meta + ws buffers
const httpPeers = new Map(); // role:cid -> peer meta
let customTerminalLines = [];
let terminalUpdatedAt = new Date().toISOString();

function parseCliPort() {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a.startsWith('--port=')) {
      const n = Number(a.slice(7));
      if (Number.isInteger(n) && n > 0 && n <= 65535) return n;
    } else if ((a === '--port' || a === '-p') && args[i + 1]) {
      const n = Number(args[i + 1]);
      if (Number.isInteger(n) && n > 0 && n <= 65535) return n;
    } else if (/^\d+$/.test(a)) {
      const n = Number(a);
      if (n > 0 && n <= 65535) return n;
    }
  }
  if (process.env.PORT) {
    const n = Number(process.env.PORT);
    if (Number.isInteger(n) && n > 0 && n <= 65535) return n;
  }
  return null;
}

function hasPromptFlag() {
  return process.argv.slice(2).includes('--prompt');
}

function promptForPort(defaultPort = DEFAULT_PORT) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(`Enter localhost port to listen on (default ${defaultPort}): `, (answer) => {
      rl.close();
      const trimmed = String(answer || '').trim();
      if (!trimmed) {
        resolve(defaultPort);
        return;
      }
      const n = Number(trimmed);
      if (!Number.isInteger(n) || n < 1 || n > 65535) {
        console.log(`Invalid port "${trimmed}", using default ${defaultPort}.`);
        resolve(defaultPort);
        return;
      }
      resolve(n);
    });
  });
}

function extractClientIp(req) {
  const fwd = req && req.headers ? req.headers['x-forwarded-for'] : '';
  const rawFwd = Array.isArray(fwd) ? fwd[0] : typeof fwd === 'string' ? fwd.split(',')[0] : '';
  const raw = String(rawFwd || (req && req.socket ? req.socket.remoteAddress : '') || '').trim();
  if (!raw || raw === '::1') return '127.0.0.1';
  return raw.replace(/^::ffff:/i, '');
}

function parseDeviceLabel(uaRaw, explicitDevice) {
  if (explicitDevice && String(explicitDevice).trim()) return String(explicitDevice).trim();
  const ua = String(uaRaw || '');
  if (!ua) return 'Unknown Device';
  let osLabel = 'Browser';
  if (/iPhone/i.test(ua)) osLabel = 'iPhone';
  else if (/iPad/i.test(ua)) osLabel = 'iPad';
  else if (/Android/i.test(ua)) osLabel = 'Android';
  else if (/Windows/i.test(ua)) osLabel = 'Windows';
  else if (/Macintosh|Mac OS/i.test(ua)) osLabel = 'macOS';
  else if (/Linux/i.test(ua)) osLabel = 'Linux';

  let browserLabel = '';
  if (/Edg\//i.test(ua)) browserLabel = 'Edge';
  else if (/CriOS|Chrome\//i.test(ua)) browserLabel = 'Chrome';
  else if (/SamsungBrowser/i.test(ua)) browserLabel = 'Samsung Browser';
  else if (/Firefox|FxiOS/i.test(ua)) browserLabel = 'Firefox';
  else if (/Safari\//i.test(ua)) browserLabel = 'Safari';

  return browserLabel ? osLabel + ' · ' + browserLabel : osLabel;
}

function pruneHttpPeers() {
  const now = Date.now();
  for (const [key, peer] of httpPeers.entries()) {
    if (now - peer.lastSeenAtMs > HTTP_PEER_TTL_MS) {
      httpPeers.delete(key);
    }
  }
}

function getActivePhoneCids() {
  pruneHttpPeers();
  const active = new Set();
  for (const peer of httpPeers.values()) {
    if (peer.role === 'phone' && peer.cid) active.add(peer.cid);
  }
  for (const meta of wsClients.values()) {
    if (meta.role === 'phone' && meta.cid) active.add(meta.cid);
  }
  return active;
}

function canAcceptPhoneDevice(cid) {
  const cleanCid = String(cid || '').trim();
  const active = getActivePhoneCids();
  if (cleanCid && active.has(cleanCid)) return true;
  return active.size < MAX_CONNECTED_DEVICES;
}

function isKnownDesktopCid(cid) {
  const cleanCid = String(cid || '').trim();
  if (!cleanCid) return false;
  if (httpPeers.has('desktop:' + cleanCid)) return true;
  for (const meta of wsClients.values()) {
    if (meta.role === 'desktop' && meta.cid === cleanCid) return true;
  }
  return false;
}

function closeWsWithReason(socket, code = 1000, reason = '') {
  if (!socket || socket.destroyed) return;
  try {
    const reasonBuf = Buffer.from(String(reason || ''), 'utf8');
    const payload = Buffer.alloc(2 + reasonBuf.length);
    payload.writeUInt16BE(code, 0);
    reasonBuf.copy(payload, 2);
    socket.end(encodeWsFrame(0x8, payload));
  } catch {
    try {
      socket.destroy();
    } catch {
      // Ignore destroy error
    }
  }
}

function disconnectPeerByCid(cid) {
  const cleanCid = String(cid || '').trim();
  if (!cleanCid) return false;
  let removed = false;
  if (httpPeers.delete('phone:' + cleanCid)) removed = true;
  if (httpPeers.delete('desktop:' + cleanCid)) removed = true;
  for (const [socket, meta] of wsClients.entries()) {
    if (meta.cid === cleanCid) {
      wsClients.delete(socket);
      removed = true;
      closeWsWithReason(socket, 4003, 'Disconnected by host');
    }
  }
  return removed;
}

function recordHttpPeer(role, cid, req, extra = {}) {
  if (role !== 'phone' && role !== 'desktop') return false;
  const cleanRole = role === 'phone' ? 'phone' : 'desktop';
  const cleanCid = String(cid || '').trim() || ('http-' + cleanRole + '-default');
  const mapKey = cleanRole + ':' + cleanCid;
  const existing = httpPeers.get(mapKey);
  const nowIso = new Date().toISOString();
  const headers = req && req.headers ? req.headers : {};
  const host = String(headers['x-forwarded-host'] || headers.host || '').trim();
  const peer = {
    cid: cleanCid,
    role: cleanRole,
    clientApp: extra.clientApp || (existing && existing.clientApp) || (cleanRole === 'phone' ? '/sign' : 'desktop'),
    page: extra.page || (existing && existing.page) || (cleanRole === 'phone' ? '/sign' : '/'),
    device: parseDeviceLabel(headers['user-agent'], extra.device) || (existing && existing.device) || cleanRole,
    ip: req ? extractClientIp(req) : ((existing && existing.ip) || '127.0.0.1'),
    host: host || (existing && existing.host) || '',
    activeSlot: extra.activeSlot !== undefined ? extra.activeSlot : (existing && existing.activeSlot),
    signerName: extra.signerName !== undefined ? extra.signerName : (existing && existing.signerName),
    connectedAt: (existing && existing.connectedAt) || nowIso,
    lastSeenAtMs: Date.now(),
  };
  httpPeers.set(mapKey, peer);
  return !existing;
}

function getConnectedPeers() {
  pruneHttpPeers();
  const merged = new Map();

  for (const peer of httpPeers.values()) {
    const key = peer.role + ':' + peer.cid;
    merged.set(key, {
      cid: peer.cid,
      role: peer.role,
      clientApp: peer.clientApp,
      page: peer.page,
      device: peer.device,
      ip: peer.ip,
      host: peer.host,
      transport: 'http',
      activeSlot: peer.activeSlot,
      signerName: peer.signerName,
      connectedAt: peer.connectedAt,
      lastSeenAt: new Date(peer.lastSeenAtMs).toISOString(),
      _sortMs: peer.lastSeenAtMs,
    });
  }

  for (const meta of wsClients.values()) {
    const cid = meta.cid || 'ws-anon';
    const key = meta.role + ':' + cid;
    const prev = merged.get(key);
    const lastMs = Math.max(meta.lastSeenAtMs || 0, prev ? prev._sortMs : 0) || Date.now();
    merged.set(key, {
      cid,
      role: meta.role,
      clientApp: meta.clientApp || (prev && prev.clientApp) || (meta.role === 'phone' ? '/sign' : 'desktop'),
      page: meta.page || (prev && prev.page) || (meta.role === 'phone' ? '/sign' : '/'),
      device: meta.device || (prev && prev.device) || meta.role,
      ip: meta.ip || (prev && prev.ip) || '127.0.0.1',
      host: meta.host || (prev && prev.host) || '',
      transport: prev ? 'ws+http' : 'ws',
      activeSlot: meta.activeSlot || (prev && prev.activeSlot),
      signerName: meta.signerName || (prev && prev.signerName),
      connectedAt: (prev && prev.connectedAt) || meta.connectedAt || new Date(lastMs).toISOString(),
      lastSeenAt: new Date(lastMs).toISOString(),
      _sortMs: lastMs,
    });
  }

  return Array.from(merged.values())
    .sort((a, b) => {
      if (a.role !== b.role) return a.role === 'phone' ? -1 : 1;
      return b._sortMs - a._sortMs;
    })
    .map(({ _sortMs, ...rest }) => rest);
}

function getPresenceCounts() {
  const peers = getConnectedPeers();
  let phone = 0;
  let desktop = 0;
  for (const p of peers) {
    if (p.role === 'phone') phone += 1;
    else desktop += 1;
  }
  return { total: phone + desktop, phone, desktop };
}

function buildBridgeBannerLines(port, lanIps) {
  const lines = [
    `Browser QR Page  : http://127.0.0.1:${port}/qr`,
    `Data Report Page : http://127.0.0.1:${port}/report`,
    `Localhost Bridge : http://localhost:${port}`,
    `Tunnel Upstream  : http://127.0.0.1:${port}`,
    `WebSocket URL    : ws://localhost:${port}/ws`,
  ];
  for (const ip of lanIps) {
    lines.push(`Phone Wi-Fi Sign : http://${ip}:${port}/sign`);
  }
  lines.push(`Phone USB (ADB)  : adb reverse tcp:${port} tcp:${port}`);
  return lines;
}

function getTerminalLines(port, lanIps) {
  const merged = [...buildBridgeBannerLines(port, lanIps), ...customTerminalLines];
  return Array.from(new Set(merged.map((l) => String(l || '').trim()).filter(Boolean)));
}

function serializeSignatures() {
  const out = {};
  for (const [slot, entry] of signatures.entries()) {
    out[slot] = entry;
  }
  return out;
}

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

function sendWsJson(socket, obj) {
  if (socket.destroyed || !socket.writable) return;
  const payload = Buffer.from(JSON.stringify(obj), 'utf8');
  socket.write(encodeWsFrame(0x1, payload));
}

function broadcast(obj) {
  const payload = Buffer.from(JSON.stringify(obj), 'utf8');
  const frame = encodeWsFrame(0x1, payload);
  for (const socket of wsClients.keys()) {
    if (!socket.destroyed && socket.writable) {
      try {
        socket.write(frame);
      } catch {
        // Ignore broken client socket
      }
    }
  }
}

function normalizeTicketDisclaimers(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (out.length >= MAX_TICKET_DISCLAIMERS) break;
    let key = '';
    let title = '';
    let description = '';
    let points = [];
    if (typeof item === 'string') {
      const clean = item.trim();
      if (!clean) continue;
      if (clean.length > 100) {
        title = 'Service Disclaimer';
        points = [clean.slice(0, 600)];
        key = 'disc-' + (out.length + 1);
      } else {
        title = clean.slice(0, 160);
        key = clean.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
      }
    } else if (item && typeof item === 'object') {
      key = String(item.key || item.id || '').trim().slice(0, 80);
      title = String(item.title || item.label || item.name || '').trim().slice(0, 160);
      description = String(item.description || item.summary || '').trim().slice(0, 320);
      if (Array.isArray(item.points)) {
        for (const p of item.points) {
          if (points.length >= MAX_DISCLAIMER_POINTS) break;
          const pt = String(p || '').trim().slice(0, 600);
          if (pt) points.push(pt);
        }
      }
      if (points.length === 0 && typeof item.text === 'string') {
        const lines = item.text.replace(/\r\n/g, '\n').split('\n');
        for (const ln of lines) {
          if (points.length >= MAX_DISCLAIMER_POINTS) break;
          const pt = ln.trim().slice(0, 600);
          if (pt) points.push(pt);
        }
      }
      if (!title && description) {
        title = description.slice(0, 160);
        description = '';
      }
      if (!title && points.length > 0) {
        title = 'Service Disclaimer';
      }
    } else {
      continue;
    }
    if (!title && points.length === 0) continue;
    const dedupeKey = (key || title || points[0] || '').toLowerCase();
    if (!dedupeKey || seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({
      key: key || ('disc-' + (out.length + 1)),
      title,
      description,
      points,
    });
  }
  return out;
}

function computeDisclaimerHash(disclaimers) {
  if (!Array.isArray(disclaimers) || disclaimers.length === 0) return '';
  const canonical = disclaimers
    .map((d) => ({
      key: String(d.key || ''),
      title: String(d.title || ''),
      description: String(d.description || ''),
      points: Array.isArray(d.points) ? d.points.map((p) => String(p || '')) : [],
    }))
    .sort((a, b) => a.key.localeCompare(b.key) || a.title.localeCompare(b.title));
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex').slice(0, 32);
}

function isCustomerDisclaimerSatisfied() {
  if (!currentTicket || !Array.isArray(currentTicket.disclaimers) || currentTicket.disclaimers.length === 0) {
    return true;
  }
  if (!currentTicket.disclaimerHash) return true;
  return Boolean(
    disclaimerAcceptance &&
    disclaimerAcceptance.accepted === true &&
    disclaimerAcceptance.hash === currentTicket.disclaimerHash &&
    String(disclaimerAcceptance.ticketId || '') === String(currentTicket.ticketId || '')
  );
}

function applyTicketUpdate(rawTicket) {
  const prevTicketId = currentTicket ? String(currentTicket.ticketId || '') : '';
  const prevHash = currentTicket ? String(currentTicket.disclaimerHash || '') : '';
  const t = rawTicket && typeof rawTicket === 'object' ? rawTicket : {};
  const disclaimers = normalizeTicketDisclaimers(t.disclaimers);
  const disclaimerHash = computeDisclaimerHash(disclaimers);
  currentTicket = {
    ticketId: String(t.ticketId || '').slice(0, 120),
    customer: String(t.customer || '').slice(0, 160),
    device: String(t.device || '').slice(0, 200),
    subject: String(t.subject || '').slice(0, 240),
    branch: String(t.branch || '').slice(0, 120),
    toBranch: String(t.toBranch || '').slice(0, 120),
    techAssigned: String(t.techAssigned || '').slice(0, 120),
    sentToTechnician: String(t.sentToTechnician || '').slice(0, 120),
    price: String(t.price || '').slice(0, 80),
    showAtt: Boolean(t.showAtt),
    disclaimers,
    disclaimerHash,
    updatedAt: new Date().toISOString(),
  };
  if (prevTicketId && currentTicket.ticketId && prevTicketId !== currentTicket.ticketId) {
    signatures.clear();
    lastRetrySlot = null;
    lastRetryAt = null;
  }
  if (
    prevTicketId !== currentTicket.ticketId ||
    prevHash !== disclaimerHash ||
    disclaimers.length === 0
  ) {
    disclaimerAcceptance = null;
  }
  const discSuffix = disclaimers.length > 0 ? ` (${disclaimers.length} disclaimer${disclaimers.length === 1 ? '' : 's'})` : '';
  console.log(`[Ticket Synced] ${currentTicket.ticketId || 'New'} — ${currentTicket.customer || 'Walk-in'}${discSuffix}`);
  return currentTicket;
}

function recordDisclaimerAcceptance({ hash, signerName, cid }) {
  if (!currentTicket || !Array.isArray(currentTicket.disclaimers) || currentTicket.disclaimers.length === 0 || !currentTicket.disclaimerHash) {
    return {
      ok: false,
      status: 400,
      code: 'NO_DISCLAIMERS',
      error: 'No disclaimers are selected on the active ticket.',
    };
  }
  const providedHash = String(hash || '').trim().slice(0, 128);
  if (!providedHash || providedHash !== currentTicket.disclaimerHash) {
    return {
      ok: false,
      status: 409,
      code: 'DISCLAIMER_STALE',
      error: 'Ticket disclaimers were updated. Please review and accept the latest disclaimer(s).',
    };
  }
  const cleanName = String(signerName || '').trim().slice(0, 120);
  const cleanCid = String(cid || '').trim().slice(0, 80);
  disclaimerAcceptance = {
    accepted: true,
    hash: currentTicket.disclaimerHash,
    ticketId: currentTicket.ticketId,
    acceptedAt: new Date().toISOString(),
    signerName: cleanName,
    cid: cleanCid,
    count: currentTicket.disclaimers.length,
    keys: currentTicket.disclaimers.map((d) => d.key),
    titles: currentTicket.disclaimers.map((d) => d.title),
  };
  console.log(
    `[Disclaimer Accepted] ${currentTicket.ticketId || 'Ticket'} (${disclaimerAcceptance.count} disclaimer${disclaimerAcceptance.count === 1 ? '' : 's'})${cleanName ? ` — ${cleanName}` : ''}`
  );
  const peers = getConnectedPeers();
  const clients = getPresenceCounts();
  const sigs = serializeSignatures();
  broadcast({
    type: 'disclaimer:update',
    ticket: currentTicket,
    disclaimerAcceptance,
    signatures: sigs,
    lastRetrySlot,
    lastRetryAt,
    clients,
    peers,
  });
  return {
    ok: true,
    status: 200,
    ticket: currentTicket,
    disclaimerAcceptance,
    signatures: sigs,
    lastRetrySlot,
    lastRetryAt,
    clients,
    peers,
  };
}

function handleWsMessage(socket, text) {
  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    return;
  }
  const senderMeta = wsClients.get(socket);
  if (senderMeta) senderMeta.lastSeenAtMs = Date.now();
  const type = String(msg && msg.type ? msg.type : '');
  if (type === 'ping') {
    sendWsJson(socket, { type: 'pong', time: Date.now() });
    return;
  }
  if (type === 'peer:hello') {
    if (senderMeta) {
      if (typeof msg.clientApp === 'string' && msg.clientApp.trim()) senderMeta.clientApp = msg.clientApp.trim();
      if (typeof msg.page === 'string' && msg.page.trim()) senderMeta.page = msg.page.trim();
      if (typeof msg.device === 'string' && msg.device.trim()) senderMeta.device = msg.device.trim();
      if (typeof msg.activeSlot === 'string') senderMeta.activeSlot = msg.activeSlot;
      if (typeof msg.signerName === 'string') senderMeta.signerName = msg.signerName.trim();
      broadcast({ type: 'presence:update', clients: getPresenceCounts(), peers: getConnectedPeers() });
    }
    return;
  }
  if (type === 'ticket:update' && msg.ticket && typeof msg.ticket === 'object') {
    applyTicketUpdate(msg.ticket);
    broadcast({
      type: 'ticket:update',
      ticket: currentTicket,
      disclaimerAcceptance,
      signatures: serializeSignatures(),
      lastRetrySlot,
      lastRetryAt,
      clients: getPresenceCounts(),
      peers: getConnectedPeers(),
    });
    return;
  }
  if (type === 'disclaimer:accept') {
    const result = recordDisclaimerAcceptance({
      hash: msg.hash || msg.disclaimerHash,
      signerName: msg.signerName,
      cid: senderMeta ? senderMeta.cid : msg.cid,
    });
    if (!result.ok) {
      sendWsJson(socket, {
        type: 'error:disclaimer',
        code: result.code,
        message: result.error,
        ticket: currentTicket,
        disclaimerAcceptance,
        signatures: serializeSignatures(),
      });
    }
    return;
  }
  if (type === 'signature:submit') {
    const slot = String(msg.slot || '');
    const dataUrl = String(msg.dataUrl || '');
    if (!VALID_SLOTS.has(slot) || !dataUrl.startsWith('data:image/')) return;
    if (slot === 'customer' && !isCustomerDisclaimerSatisfied()) {
      sendWsJson(socket, {
        type: 'error:disclaimer',
        code: 'DISCLAIMER_REQUIRED',
        message: 'Customer must accept the selected ticket disclaimer(s) before signing.',
        ticket: currentTicket,
        disclaimerAcceptance,
        signatures: serializeSignatures(),
      });
      return;
    }
    const entry = {
      slot,
      dataUrl,
      signerName: String(msg.signerName || '').trim().slice(0, 120),
      signedAt: new Date().toISOString(),
    };
    signatures.set(slot, entry);
    if (lastRetrySlot === slot) {
      lastRetrySlot = null;
      lastRetryAt = null;
    }
    if (senderMeta) {
      senderMeta.activeSlot = slot;
      if (entry.signerName) senderMeta.signerName = entry.signerName;
      if (senderMeta.role === 'phone') {
        recordHttpPeer('phone', senderMeta.cid, null, {
          clientApp: '/sign',
          page: '/sign',
          device: senderMeta.device,
          activeSlot: slot,
          signerName: entry.signerName,
        });
      }
    }
    console.log(`[Signature Captured] Slot: ${slot}${entry.signerName ? ` (${entry.signerName})` : ''}`);
    broadcast({
      type: 'signature:update',
      slot,
      signature: entry,
      signatures: serializeSignatures(),
      disclaimerAcceptance,
      lastRetrySlot,
      lastRetryAt,
      clients: getPresenceCounts(),
      peers: getConnectedPeers(),
    });
    return;
  }
  if (type === 'signature:submit-batch' && Array.isArray(msg.items)) {
    const validEntries = [];
    for (const rawItem of msg.items.slice(0, 10)) {
      const slot = String((rawItem && rawItem.slot) || '');
      const dataUrl = String((rawItem && rawItem.dataUrl) || '');
      if (!VALID_SLOTS.has(slot) || !dataUrl.startsWith('data:image/')) continue;
      validEntries.push({
        slot,
        dataUrl,
        signerName: String((rawItem && rawItem.signerName) || '').trim().slice(0, 120),
        signedAt: new Date().toISOString(),
      });
    }
    if (validEntries.some((it) => it.slot === 'customer') && !isCustomerDisclaimerSatisfied()) {
      sendWsJson(socket, {
        type: 'error:disclaimer',
        code: 'DISCLAIMER_REQUIRED',
        message: 'Customer must accept the selected ticket disclaimer(s) before signing.',
        ticket: currentTicket,
        disclaimerAcceptance,
        signatures: serializeSignatures(),
      });
      return;
    }
    const updatedSlots = [];
    for (const entry of validEntries) {
      signatures.set(entry.slot, entry);
      if (lastRetrySlot === entry.slot) {
        lastRetrySlot = null;
        lastRetryAt = null;
      }
      updatedSlots.push(entry.slot);
    }
    if (updatedSlots.length > 0) {
      console.log(`[Signatures Captured Batch] Slots: ${updatedSlots.join(', ')}`);
      broadcast({
        type: 'signature:update',
        slot: updatedSlots[updatedSlots.length - 1],
        signatures: serializeSignatures(),
        disclaimerAcceptance,
        lastRetrySlot,
        lastRetryAt,
        clients: getPresenceCounts(),
        peers: getConnectedPeers(),
      });
    }
    return;
  }
  if (type === 'signature:retry') {
    const slot = String(msg.slot || '');
    if (!VALID_SLOTS.has(slot)) return;
    signatures.delete(slot);
    lastRetrySlot = slot;
    lastRetryAt = new Date().toISOString();
    console.log(`[Signature Retry Requested] Slot: ${slot}`);
    broadcast({
      type: 'signature:retry',
      slot,
      lastRetrySlot,
      lastRetryAt,
      signatures: serializeSignatures(),
      disclaimerAcceptance,
      clients: getPresenceCounts(),
      peers: getConnectedPeers(),
    });
    return;
  }
  if (type === 'signature:clear') {
    const slot = msg.slot ? String(msg.slot) : null;
    if (slot && VALID_SLOTS.has(slot)) {
      signatures.delete(slot);
      if (slot === 'customer') disclaimerAcceptance = null;
      if (lastRetrySlot === slot) {
        lastRetrySlot = null;
        lastRetryAt = null;
      }
      console.log(`[Signature Cleared] Slot: ${slot}`);
    } else {
      signatures.clear();
      disclaimerAcceptance = null;
      lastRetrySlot = null;
      lastRetryAt = null;
      console.log('[Signatures Cleared] All slots');
    }
    broadcast({
      type: 'signature:clear',
      slot,
      lastRetrySlot,
      lastRetryAt,
      signatures: serializeSignatures(),
      disclaimerAcceptance,
      clients: getPresenceCounts(),
      peers: getConnectedPeers(),
    });
  }
}

function processWsFrames(socket, meta) {
  while (meta.buf.length >= 2) {
    const first = meta.buf[0];
    const second = meta.buf[1];
    const fin = (first & 0x80) !== 0;
    const opcode = first & 0x0f;
    const masked = (second & 0x80) !== 0;
    let payloadLen = second & 0x7f;
    let offset = 2;

    if (payloadLen === 126) {
      if (meta.buf.length < 4) return;
      payloadLen = meta.buf.readUInt16BE(2);
      offset = 4;
    } else if (payloadLen === 127) {
      if (meta.buf.length < 10) return;
      payloadLen = Number(meta.buf.readBigUInt64BE(2));
      offset = 10;
    }

    if (payloadLen > 10 * 1024 * 1024) {
      socket.destroy();
      return;
    }

    const maskBytes = masked ? 4 : 0;
    const totalLen = offset + maskBytes + payloadLen;
    if (meta.buf.length < totalLen) return;

    let payload = meta.buf.subarray(offset + maskBytes, totalLen);
    if (masked) {
      const mask = meta.buf.subarray(offset, offset + 4);
      const unmasked = Buffer.allocUnsafe(payloadLen);
      for (let i = 0; i < payloadLen; i += 1) {
        unmasked[i] = payload[i] ^ mask[i % 4];
      }
      payload = unmasked;
    }

    meta.buf = meta.buf.subarray(totalLen);

    if (opcode === 0x8) {
      try {
        socket.end(encodeWsFrame(0x8, Buffer.alloc(0)));
      } catch {
        socket.destroy();
      }
      return;
    }
    if (opcode === 0x9) {
      if (!socket.destroyed && socket.writable) {
        socket.write(encodeWsFrame(0xa, payload));
      }
      continue;
    }
    if (opcode === 0xa) {
      continue;
    }

    if (opcode === 0x1 || opcode === 0x2) {
      if (fin) {
        meta.fragActive = false;
        meta.fragChunks = [];
        handleWsMessage(socket, payload.toString('utf8'));
      } else {
        meta.fragActive = true;
        meta.fragChunks = [payload];
      }
      continue;
    }

    if (opcode === 0x0 && meta.fragActive) {
      meta.fragChunks.push(payload);
      if (fin) {
        const assembled = Buffer.concat(meta.fragChunks).toString('utf8');
        meta.fragActive = false;
        meta.fragChunks = [];
        handleWsMessage(socket, assembled);
      }
    }
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 20 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Authorization');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Cache-Control', 'no-store');
}

function sendJson(res, status, data) {
  setCorsHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function loadLocalEnvFiles() {
  const candidates = [
    path.join(BRIDGE_DIR, '.env'),
    path.join(BRIDGE_DIR, '.env.local'),
    path.join(process.cwd(), '.env'),
    path.join(process.cwd(), '.env.local'),
  ];
  const seen = new Set();
  for (const filePath of candidates) {
    if (seen.has(filePath)) continue;
    seen.add(filePath);
    try {
      if (!fs.existsSync(filePath)) continue;
      const raw = fs.readFileSync(filePath, 'utf8');
      for (const rawLine of raw.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        const key = line.slice(0, eq).trim();
        let val = line.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (/^[A-Z0-9_]+$/.test(key) && !(key in process.env)) {
          process.env[key] = val;
        }
      }
    } catch {
      // Ignore unreadable env file
    }
  }
}

const ALLOWED_SMTP_PORTS = new Set([25, 465, 587, 2525]);
const STRICT_EMAIL_RE = /^[^\s@<>()[\]\\,;:\"]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const DEFAULT_WIZZMAIL_HOST = 'mail.wizztt.com';
const DEFAULT_WIZZMAIL_PORT = 465;
const DEFAULT_WIZZMAIL_WEBMAIL = 'https://mail.wizztt.com:2096/';

function isLoopbackClient(req) {
  const rawSock = String((req && req.socket ? req.socket.remoteAddress : '') || '').trim();
  const cleanSock = rawSock.replace(/^::ffff:/i, '');
  return cleanSock === '127.0.0.1' || cleanSock === '::1';
}

function isAllowedEmailOrigin(req, port) {
  if (!isLoopbackClient(req)) return false;
  const origin = String((req && req.headers ? req.headers.origin : '') || '').trim();
  if (!origin) return true; // Direct local CLI / GM_xmlhttpRequest without Origin
  const allowed = new Set([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    'https://crm.thewizzcomputers.com',
  ]);
  return allowed.has(origin);
}

function readSignerWizzmailFile() {
  try {
    if (!fs.existsSync(WIZZMAIL_CONFIG_PATH)) return null;
    const raw = fs.readFileSync(WIZZMAIL_CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      host: String(parsed.host || '').trim(),
      port: Number(parsed.port || 0),
      user: String(parsed.user || '').trim(),
      pass: String(parsed.pass || ''),
      webmailUrl: String(parsed.webmailUrl || '').trim(),
      updatedAt: String(parsed.updatedAt || ''),
    };
  } catch {
    return null;
  }
}

function getResolvedWizzmailConfig() {
  const fileCfg = readSignerWizzmailFile() || {};
  const envHost = String(process.env.WIZZMAIL_HOST || '').trim();
  const envPort = Number(process.env.WIZZMAIL_PORT || 0);
  const envUser = String(process.env.WIZZMAIL_USER || '').trim();
  const envPass = String(process.env.WIZZMAIL_PASS || '');
  const envWebmail = String(process.env.WIZZMAIL_WEBMAIL_URL || '').trim();

  const host = envHost || fileCfg.host || DEFAULT_WIZZMAIL_HOST;
  const port = ALLOWED_SMTP_PORTS.has(envPort)
    ? envPort
    : ALLOWED_SMTP_PORTS.has(Number(fileCfg.port))
    ? Number(fileCfg.port)
    : DEFAULT_WIZZMAIL_PORT;
  const user = envUser || fileCfg.user || '';
  const pass = envPass || fileCfg.pass || '';
  const rawWebmail = envWebmail || fileCfg.webmailUrl || DEFAULT_WIZZMAIL_WEBMAIL;
  const webmailUrl = /^https?:\/\//i.test(rawWebmail) ? rawWebmail : DEFAULT_WIZZMAIL_WEBMAIL;

  const envConfigured = Boolean(envUser && envPass);
  const signerFileConfigured = Boolean(fileCfg.user && fileCfg.pass);
  const source = envConfigured ? 'env' : signerFileConfigured ? 'signer-file' : fileCfg.user ? 'signer-partial' : 'none';

  return {
    host,
    port,
    user,
    pass,
    webmailUrl,
    envConfigured,
    signerFileConfigured,
    hasPassword: Boolean(pass),
    configured: Boolean(user && pass),
    source,
  };
}

function getPublicWizzmailStatus() {
  const cfg = getResolvedWizzmailConfig();
  return {
    ok: true,
    configured: cfg.configured,
    hasPassword: cfg.hasPassword,
    envConfigured: cfg.envConfigured,
    signerFileConfigured: cfg.signerFileConfigured,
    defaultHost: cfg.host,
    defaultPort: cfg.port,
    defaultUser: cfg.user,
    webmailUrl: cfg.webmailUrl,
    source: cfg.source,
  };
}

async function saveSignerWizzmailFile(input) {
  const prev = readSignerWizzmailFile() || {};
  const user = String(input.user !== undefined ? input.user : prev.user || '').trim();
  const host = String(input.host !== undefined ? input.host : prev.host || DEFAULT_WIZZMAIL_HOST).trim().toLowerCase();
  const port = Number(input.port !== undefined ? input.port : prev.port || DEFAULT_WIZZMAIL_PORT);
  const rawWeb = String(input.webmailUrl !== undefined ? input.webmailUrl : prev.webmailUrl || DEFAULT_WIZZMAIL_WEBMAIL).trim();
  const incomingPass = input.pass !== undefined ? String(input.pass) : '';
  const pass = incomingPass || String(prev.pass || '');

  if (!STRICT_EMAIL_RE.test(user)) {
    throw new Error('Enter a valid WizzMail email address');
  }
  await resolveSafeSmtpHost(host, port);
  if (rawWeb && !/^https?:\/\//i.test(rawWeb)) {
    throw new Error('WizzMail webmail URL must start with https:// or http://');
  }
  if (!pass) {
    throw new Error('Enter your WizzMail password to save it on the signer');
  }

  const next = {
    host,
    port,
    user,
    pass,
    webmailUrl: rawWeb || DEFAULT_WIZZMAIL_WEBMAIL,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(WIZZMAIL_CONFIG_PATH, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  if (process.platform !== 'win32') {
    try { fs.chmodSync(WIZZMAIL_CONFIG_PATH, 0o600); } catch {}
  }
  return getPublicWizzmailStatus();
}

function clearSignerWizzmailFile() {
  try {
    if (fs.existsSync(WIZZMAIL_CONFIG_PATH)) {
      fs.unlinkSync(WIZZMAIL_CONFIG_PATH);
    }
  } catch {}
  return getPublicWizzmailStatus();
}

function hasWizzmailSetupFlag() {
  return process.argv.slice(2).some((a) => a === '--wizzmail' || a === '--wizzmail-only');
}

function promptLine(question, defaultValue = '') {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const suffix = defaultValue ? ` [${defaultValue}]` : '';
    rl.question(`${question}${suffix}: `, (answer) => {
      rl.close();
      const trimmed = String(answer || '').trim();
      resolve(trimmed || defaultValue);
    });
  });
}

function promptPasswordHidden(question) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) {
      promptLine(question, '').then(resolve);
      return;
    }
    const stdin = process.stdin;
    const stdout = process.stdout;
    stdout.write(`${question}: `);
    let val = '';
    const wasRaw = Boolean(stdin.isRaw);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (ch) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n' || c === '\u0004') {
          stdin.setRawMode(wasRaw);
          stdin.removeListener('data', onData);
          stdin.pause();
          stdout.write('\n');
          resolve(val);
          return;
        } else if (c === '\u0003') {
          stdin.setRawMode(wasRaw);
          stdin.removeListener('data', onData);
          stdout.write('\n');
          process.exit(130);
        } else if (c === '\u007f' || c === '\b') {
          if (val.length > 0) {
            val = val.slice(0, -1);
            stdout.write('\b \b');
          }
        } else {
          val += c;
          stdout.write('*');
        }
      }
    };
    stdin.on('data', onData);
  });
}

async function runWizzmailCliSetup() {
  const current = getResolvedWizzmailConfig();
  console.log('');
  console.log('=== WizzMail Signer Setup (stored locally on this PC, never in browser) ===');
  const user = await promptLine('Your WizzMail email', current.user || '');
  const host = await promptLine('WizzMail SMTP host', current.host || DEFAULT_WIZZMAIL_HOST);
  const portRaw = await promptLine('WizzMail SMTP port (465 SSL or 587 TLS)', String(current.port || DEFAULT_WIZZMAIL_PORT));
  const webmailUrl = await promptLine('WizzMail Webmail URL', current.webmailUrl || DEFAULT_WIZZMAIL_WEBMAIL);
  const passPrompt = current.signerFileConfigured
    ? 'WizzMail password (leave blank to keep existing saved password)'
    : 'WizzMail password';
  const pass = await promptPasswordHidden(passPrompt);
  await saveSignerWizzmailFile({ user, host, port: Number(portRaw), webmailUrl, pass });
  console.log(`[WizzMail Signer] Saved securely to ${WIZZMAIL_CONFIG_PATH} (owner-only permissions).`);
  console.log('');
}

// ============================================================
// Local JSON Data Store & Chart.js Analytics Report (/report)
// ============================================================
function parseMoneyNumber(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const cleaned = String(val || '').replace(/[^0-9.-]/g, '');
  if (!cleaned) return 0;
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function roundMoney(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function normalizePartRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const part = String(raw.part || raw.description || raw.name || '').trim();
  const serial = String(raw.serial || '').trim();
  const qtyRaw = Number.parseFloat(String(raw.qty ?? raw.quantity ?? '1').replace(/[^0-9.-]/g, ''));
  const qty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? qtyRaw : 1;
  const price = roundMoney(parseMoneyNumber(raw.price ?? raw.unitCost ?? 0));
  const extendedRaw = parseMoneyNumber(raw.extended);
  const extended = extendedRaw > 0 ? roundMoney(extendedRaw) : roundMoney(qty * price);
  if (!part && !serial && price <= 0 && extended <= 0) return null;
  return { part, serial: serial || 'N/A', qty, price, extended };
}

function normalizeTriCheck(val) {
  const s = String(val ?? '').trim().toLowerCase();
  if (s === 'yes' || s === 'true' || s === '1') return 'yes';
  if (s === 'no' || s === 'false' || s === '0') return 'no';
  return '';
}

function normalizeModeValue(raw) {
  const m = String((raw && raw.mode) || '').trim().toLowerCase();
  const bs = String((raw && raw.buildSource) || '').trim().toLowerCase();
  const tc = String((raw && raw.ticketCategory) || '').trim().toLowerCase();
  if (m === 'rma' || tc === 'rma' || bs === 'rma') return 'rma';
  if (m === 'stock' || bs === 'stock') return 'stock';
  if (m === 'build' || m === 'customer_build' || tc === 'build') return 'build';
  if (!m && raw && raw.rmaNumber) return 'rma';
  return 'customer';
}

function normalizeRecordPayload(raw, existing = null) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const nowIso = new Date().toISOString();
  const mode = normalizeModeValue(obj);
  const ticketId = String(obj.ticketId || (existing && existing.ticketId) || '').trim();
  const id = String(obj.id || (existing && existing.id) || ('rec-' + crypto.randomBytes(6).toString('hex'))).trim();
  const recordKey = String(
    obj.recordKey || (existing && existing.recordKey) || (ticketId ? `${mode}:${ticketId}` : id)
  ).trim();

  const rawParts = Array.isArray(obj.parts)
    ? obj.parts
    : Array.isArray(obj.buildParts)
    ? obj.buildParts
    : existing && Array.isArray(existing.parts)
    ? existing.parts
    : [];
  const parts = rawParts.map(normalizePartRecord).filter(Boolean);
  const partsTotal = roundMoney(parts.reduce((sum, p) => sum + (p.extended || 0), 0));
  const diagnosticFee = roundMoney(parseMoneyNumber(obj.diagnosticFee ?? (existing && existing.diagnosticFee) ?? 0));
  const serviceCharge = roundMoney(parseMoneyNumber(obj.serviceCharge ?? (existing && existing.serviceCharge) ?? 0));
  const creditAmount = roundMoney(parseMoneyNumber(obj.creditAmount ?? (existing && existing.creditAmount) ?? 0));
  const priceCustom = Boolean(obj.priceCustom ?? (existing && existing.priceCustom));
  const explicitPriceNum = roundMoney(parseMoneyNumber(obj.price ?? obj.ticketTotal ?? obj.totalValue ?? obj.priceLabel ?? (existing && existing.ticketTotal) ?? 0));
  const computedTotal = roundMoney(partsTotal + diagnosticFee + serviceCharge);
  const ticketTotal = priceCustom && explicitPriceNum > 0
    ? explicitPriceNum
    : computedTotal > 0
    ? computedTotal
    : explicitPriceNum > 0
    ? explicitPriceNum
    : (mode === 'rma' && creditAmount > 0 ? creditAmount : 0);

  const toBranch = String(obj.toBranch ?? (existing && existing.toBranch) ?? '').trim();
  const sentToTechnician = String(obj.sentToTechnician ?? (existing && existing.sentToTechnician) ?? '').trim();
  const hideAttBox = Boolean(obj.hideAttBox);
  const transferActive =
    typeof obj.transferActive === 'boolean'
      ? obj.transferActive
      : !hideAttBox && Boolean(toBranch || sentToTechnician);

  const diagPaidCheck = normalizeTriCheck(
    obj.diagPaidCheck !== undefined ? obj.diagPaidCheck : obj.diagnosticPaid !== undefined ? obj.diagnosticPaid : (existing && existing.diagPaidCheck)
  );
  const itemCheckedCheck = normalizeTriCheck(
    obj.itemCheckedCheck !== undefined ? obj.itemCheckedCheck : obj.itemChecked !== undefined ? obj.itemChecked : (existing && existing.itemCheckedCheck)
  );
  const transferServiceCheck = normalizeTriCheck(
    obj.transferServiceCheck !== undefined
      ? obj.transferServiceCheck
      : obj.transferToServiceCenter !== undefined
      ? obj.transferToServiceCenter
      : (existing && existing.transferServiceCheck)
  );

  const rawDisclaimers = Array.isArray(obj.disclaimers)
    ? obj.disclaimers.map((d) => String(d || '').trim()).filter(Boolean)
    : existing && Array.isArray(existing.disclaimers)
    ? existing.disclaimers
    : [];

  const signedSlots = Array.isArray(obj.signedSlots)
    ? obj.signedSlots.map((s) => String(s || '').trim()).filter(Boolean)
    : obj.signatures && typeof obj.signatures === 'object'
    ? Object.keys(obj.signatures).filter((k) => Boolean(obj.signatures[k]))
    : existing && Array.isArray(existing.signedSlots)
    ? existing.signedSlots
    : [];

  const createdAtRaw = String(obj.createdAt || (existing && existing.createdAt) || nowIso).trim();
  const createdAt = Number.isNaN(Date.parse(createdAtRaw)) ? nowIso : createdAtRaw;

  const loggedBy = String(obj.loggedBy ?? obj.myName ?? obj.operatorName ?? (existing && existing.loggedBy) ?? '').trim();
  const crmAssignee = String(obj.crmAssignee ?? (existing && existing.crmAssignee) ?? '').trim();
  const rawTech = String(obj.techAssigned ?? obj.tech ?? '').trim();
  const existingTech = String((existing && existing.techAssigned) || '').trim();
  let resolvedTech = rawTech;
  if (!resolvedTech || resolvedTech.toLowerCase() === 'unassigned') {
    if (existingTech && existingTech.toLowerCase() !== 'unassigned') {
      resolvedTech = existingTech;
    } else if (loggedBy) {
      resolvedTech = loggedBy;
    } else {
      resolvedTech = 'Unassigned';
    }
  }

  const incomingAction = String(obj.action ?? '').trim().toLowerCase();
  const prevAction = String((existing && existing.action) || '').trim().toLowerCase();
  const FINALIZED_ACTIONS = new Set([
    'print', 'save-png', 'wizzmail-smtp', 'wizzmail-web', 'email-eml', 'email-mailto',
    'export-json', 'stock-print', 'stock-png', 'stock-json', 'rma-print', 'rma-png', 'rma-log', 'manual-log', 'imported'
  ]);
  const PASSIVE_ACTIONS = new Set(['opened', 'created', 'auto-saved', 'stock-draft', 'stock-queued', 'logged']);
  let resolvedAction = incomingAction || prevAction || 'logged';
  if (prevAction && FINALIZED_ACTIONS.has(prevAction) && PASSIVE_ACTIONS.has(resolvedAction)) {
    resolvedAction = prevAction;
  }

  const rmaNumber = String(obj.rmaNumber ?? (existing && existing.rmaNumber) ?? '').trim();
  const rmaStatus = String(
    obj.rmaStatus ?? (existing && existing.rmaStatus) ?? (mode === 'rma' ? 'Pending' : '')
  ).trim();
  const rmaType = String(
    obj.rmaType ?? (existing && existing.rmaType) ?? (mode === 'rma' ? 'Warranty Replacement' : '')
  ).trim();
  const vendor = String(obj.vendor ?? (existing && existing.vendor) ?? '').trim();
  const invoice = String(obj.invoice ?? (existing && existing.invoice) ?? '').trim();
  const purchaseDate = String(obj.purchaseDate ?? (existing && existing.purchaseDate) ?? '').trim();
  const trackingNumber = String(obj.trackingNumber ?? (existing && existing.trackingNumber) ?? '').trim();
  const replacementSerial = String(obj.replacementSerial ?? (existing && existing.replacementSerial) ?? '').trim();

  return {
    id,
    recordKey,
    ticketId: ticketId || id,
    mode,
    buildSource: mode === 'stock' ? 'stock' : mode === 'rma' ? 'rma' : 'customer',
    buildType: String(obj.buildType ?? (existing && existing.buildType) ?? '').trim(),
    customer: String(obj.customer ?? obj.customerName ?? (existing && existing.customer) ?? (mode === 'stock' ? 'From Stock' : mode === 'rma' ? 'Store / RMA' : 'Walk-in Customer')).trim() || (mode === 'stock' ? 'From Stock' : mode === 'rma' ? 'Store / RMA' : 'Walk-in Customer'),
    phone: String(obj.phone ?? (existing && existing.phone) ?? '').trim(),
    email: String(obj.email ?? (existing && existing.email) ?? '').trim(),
    branch: String(obj.branch ?? (existing && existing.branch) ?? 'Unspecified').trim() || 'Unspecified',
    toBranch: transferActive ? toBranch : '',
    techAssigned: resolvedTech,
    loggedBy,
    crmAssignee: crmAssignee || resolvedTech,
    sentToTechnician: transferActive ? sentToTechnician : '',
    transferActive,
    diagPaidCheck,
    itemCheckedCheck,
    transferServiceCheck,
    rmaNumber,
    rmaStatus,
    rmaType,
    vendor,
    invoice,
    purchaseDate,
    trackingNumber,
    replacementSerial,
    creditAmount,
    category: String(obj.category ?? (existing && existing.category) ?? (mode === 'stock' ? 'Stock Build' : mode === 'rma' ? 'RMA / Warranty' : 'Laptops & desktops')).trim(),
    device: String(obj.device ?? (existing && existing.device) ?? '').trim(),
    serial: String(obj.serial ?? (existing && existing.serial) ?? '').trim() || 'N/A',
    subject: String(obj.subject ?? (existing && existing.subject) ?? '').trim(),
    description: String(obj.description ?? (existing && existing.description) ?? '').trim(),
    workDone: String(obj.workDone ?? (existing && existing.workDone) ?? '').trim(),
    chargeNote: String(obj.chargeNote ?? (existing && existing.chargeNote) ?? '').trim(),
    disclaimers: rawDisclaimers,
    parts,
    partsCount: parts.length,
    diagnosticFee,
    serviceCharge,
    partsTotal,
    priceCustom,
    ticketTotal,
    priceLabel: ticketTotal > 0 ? `TT$ ${ticketTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : String(obj.price || '').trim() || 'TT$ 0.00',
    action: resolvedAction,
    signatureCount: Math.max(Number(obj.signatureCount || 0), signedSlots.length),
    signedSlots,
    createdAt,
    updatedAt: nowIso,
  };
}

function normalizePresetPayload(raw, existing = null) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const nowIso = new Date().toISOString();
  const id = String(obj.id || (existing && existing.id) || ('pre-' + crypto.randomBytes(5).toString('hex'))).trim();
  const name = String(obj.name || (existing && existing.name) || obj.device || obj.buildType || 'Saved Build Kit').trim().slice(0, 80);
  const rawParts = Array.isArray(obj.parts)
    ? obj.parts
    : Array.isArray(obj.buildParts)
    ? obj.buildParts
    : [];
  const parts = rawParts.map(normalizePartRecord).filter(Boolean);
  return {
    id,
    name: name || 'Saved Build Kit',
    mode: normalizeModeValue(obj),
    buildType: String(obj.buildType || 'New Stock System Build').trim(),
    branch: String(obj.branch || '').trim(),
    device: String(obj.device || '').trim(),
    description: String(obj.description || '').trim(),
    price: String(obj.price || '').trim(),
    priceCustom: Boolean(obj.priceCustom),
    diagnosticFee: String(obj.diagnosticFee || '').trim(),
    serviceCharge: String(obj.serviceCharge || '').trim(),
    parts,
    createdAt: String(obj.createdAt || (existing && existing.createdAt) || nowIso),
    updatedAt: nowIso,
  };
}

function normalizeStoreData(parsed) {
  const obj = parsed && typeof parsed === 'object' ? parsed : {};
  const records = Array.isArray(obj.records) ? obj.records.map((r) => normalizeRecordPayload(r, r)) : [];
  const presets = Array.isArray(obj.presets) ? obj.presets.map((p) => normalizePresetPayload(p, p)) : [];
  const stockQueue = Array.isArray(obj.stockQueue) ? obj.stockQueue : [];
  const profileObj = obj.profile && typeof obj.profile === 'object' ? obj.profile : {};
  return {
    version: 1,
    updatedAt: String(obj.updatedAt || new Date().toISOString()),
    profile: {
      myName: String(profileObj.myName || '').trim(),
      updatedAt: String(profileObj.updatedAt || ''),
    },
    records,
    presets,
    stockQueue,
  };
}

function ensureStorePath() {
  const candidates = [activeRecordsStorePath, path.join(os.homedir(), '.wizz-records.json')];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) {
      activeRecordsStorePath = cand;
      return cand;
    }
  }
  return activeRecordsStorePath;
}

function readRecordsStore() {
  const filePath = ensureStorePath();
  try {
    if (!fs.existsSync(filePath)) {
      return { version: 1, updatedAt: new Date().toISOString(), profile: { myName: '', updatedAt: '' }, records: [], presets: [], stockQueue: [] };
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) {
      return { version: 1, updatedAt: new Date().toISOString(), profile: { myName: '', updatedAt: '' }, records: [], presets: [], stockQueue: [] };
    }
    return normalizeStoreData(JSON.parse(raw));
  } catch {
    return { version: 1, updatedAt: new Date().toISOString(), profile: { myName: '', updatedAt: '' }, records: [], presets: [], stockQueue: [] };
  }
}

function writeRecordsStore(store) {
  const normalized = normalizeStoreData(store);
  normalized.updatedAt = new Date().toISOString();
  const jsonText = JSON.stringify(normalized, null, 2);
  const candidates = [activeRecordsStorePath, path.join(os.homedir(), '.wizz-records.json')];
  let lastErr = null;
  for (const target of candidates) {
    try {
      const dir = path.dirname(target);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const tmp = `${target}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, jsonText, 'utf8');
      fs.renameSync(tmp, target);
      activeRecordsStorePath = target;
      return normalized;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Failed to write records JSON store');
}

function matchesPersonToken(candidate, queryName) {
  const a = String(candidate || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const b = String(queryName || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;
  return a.includes(b) || b.includes(a);
}

function filterStoreRecords(records, queryObj) {
  const q = queryObj || {};
  const mode = String(q.mode || '').trim().toLowerCase();
  const branch = String(q.branch || '').trim().toLowerCase();
  const tech = String(q.tech || '').trim().toLowerCase();
  const rmaStatus = String(q.rmaStatus || '').trim().toLowerCase();
  const scope = String(q.scope || '').trim().toLowerCase();
  const myName = String(q.myName || '').trim().toLowerCase();
  const from = String(q.from || '').trim();
  const to = String(q.to || '').trim();
  const search = String(q.q || '').trim().toLowerCase();

  return records
    .filter((rec) => {
      if (mode && mode !== 'all' && rec.mode !== mode) return false;
      if (branch && branch !== 'all' && rec.branch.toLowerCase() !== branch) return false;
      if (rmaStatus && rmaStatus !== 'all' && String(rec.rmaStatus || '').trim().toLowerCase() !== rmaStatus) return false;
      if (tech && tech !== 'all') {
        const matchesTech =
          matchesPersonToken(rec.techAssigned, tech) ||
          matchesPersonToken(rec.sentToTechnician, tech) ||
          matchesPersonToken(rec.loggedBy, tech);
        if (!matchesTech) return false;
      }
      if (scope === 'mine' && myName) {
        const hasTech = Boolean(rec.techAssigned && rec.techAssigned.toLowerCase() !== 'unassigned');
        const matchesMe =
          matchesPersonToken(rec.techAssigned, myName) ||
          matchesPersonToken(rec.sentToTechnician, myName) ||
          (!hasTech && matchesPersonToken(rec.loggedBy, myName));
        if (!matchesMe) return false;
      } else if (scope === 'assigned-or-me') {
        const hasTech = Boolean(rec.techAssigned && rec.techAssigned.toLowerCase() !== 'unassigned');
        const matchesMe = Boolean(
          myName &&
          (matchesPersonToken(rec.techAssigned, myName) ||
           matchesPersonToken(rec.sentToTechnician, myName) ||
           matchesPersonToken(rec.loggedBy, myName))
        );
        if (!hasTech && !matchesMe) return false;
      }
      const dateDay = String(rec.updatedAt || rec.createdAt || '').slice(0, 10);
      if (from && dateDay && dateDay < from) return false;
      if (to && dateDay && dateDay > to) return false;
      if (search) {
        const hay = [
          rec.ticketId,
          rec.customer,
          rec.device,
          rec.serial,
          rec.branch,
          rec.toBranch,
          rec.techAssigned,
          rec.loggedBy,
          rec.category,
          rec.buildType,
          rec.description,
          rec.workDone,
          rec.rmaNumber,
          rec.rmaStatus,
          rec.rmaType,
          rec.vendor,
          rec.invoice,
          rec.trackingNumber,
          rec.replacementSerial,
          ...(Array.isArray(rec.parts) ? rec.parts.map((p) => `${p.part} ${p.serial}`) : []),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    })
    .sort((a, b) => Date.parse(b.updatedAt || b.createdAt || '') - Date.parse(a.updatedAt || a.createdAt || ''));
}

function summarizeStoreRecords(records) {
  const summary = {
    totalCount: records.length,
    customerCount: 0,
    buildCount: 0,
    stockCount: 0,
    rmaCount: 0,
    rmaOpenCount: 0,
    rmaResolvedCount: 0,
    totalRmaCredit: 0,
    transferCount: 0,
    totalRevenue: 0,
    totalPartsValue: 0,
    totalDiagFees: 0,
    totalServiceCharges: 0,
    totalPartsUnits: 0,
    avgTicketValue: 0,
    byBranch: {},
    byCategory: {},
    byTech: {},
    byDate: {},
    byMode: { customer: 0, build: 0, stock: 0, rma: 0 },
    byRmaStatus: {},
    byVendor: {},
    topParts: [],
  };

  const partsMap = new Map();
  const RESOLVED_RMA = new Set(['replaced', 'credited', 'closed', 'completed', 'denied']);

  for (const r of records) {
    if (r.mode === 'rma') summary.rmaCount += 1;
    else if (r.mode === 'stock') summary.stockCount += 1;
    else if (r.mode === 'build') summary.buildCount += 1;
    else summary.customerCount += 1;
    summary.byMode[r.mode] = (summary.byMode[r.mode] || 0) + 1;
    if (r.transferActive) summary.transferCount += 1;

    if (r.mode === 'rma' || r.rmaNumber) {
      const st = r.rmaStatus || 'Pending';
      if (!summary.byRmaStatus[st]) summary.byRmaStatus[st] = { count: 0, credit: 0 };
      summary.byRmaStatus[st].count += 1;
      const cred = Number(r.creditAmount || r.ticketTotal || 0);
      summary.byRmaStatus[st].credit = roundMoney(summary.byRmaStatus[st].credit + cred);
      summary.totalRmaCredit = roundMoney(summary.totalRmaCredit + cred);
      if (RESOLVED_RMA.has(st.toLowerCase())) summary.rmaResolvedCount += 1;
      else summary.rmaOpenCount += 1;

      const vName = r.vendor || 'Unspecified Vendor';
      if (!summary.byVendor[vName]) summary.byVendor[vName] = { count: 0, credit: 0 };
      summary.byVendor[vName].count += 1;
      summary.byVendor[vName].credit = roundMoney(summary.byVendor[vName].credit + cred);
    }

    const total = Number(r.ticketTotal || 0);
    const partsVal = Number(r.partsTotal || 0);
    const diagVal = Number(r.diagnosticFee || 0);
    const svcVal = Number(r.serviceCharge || 0);
    summary.totalRevenue += total;
    summary.totalPartsValue += partsVal;
    summary.totalDiagFees += diagVal;
    summary.totalServiceCharges += svcVal;

    const br = r.branch || 'Unspecified';
    if (!summary.byBranch[br]) summary.byBranch[br] = { count: 0, total: 0 };
    summary.byBranch[br].count += 1;
    summary.byBranch[br].total = roundMoney(summary.byBranch[br].total + total);

    const cat = r.category || 'General';
    if (!summary.byCategory[cat]) summary.byCategory[cat] = { count: 0, total: 0 };
    summary.byCategory[cat].count += 1;
    summary.byCategory[cat].total = roundMoney(summary.byCategory[cat].total + total);

    const tech = r.techAssigned || 'Unassigned';
    if (!summary.byTech[tech]) summary.byTech[tech] = { count: 0, total: 0 };
    summary.byTech[tech].count += 1;
    summary.byTech[tech].total = roundMoney(summary.byTech[tech].total + total);

    const day = String(r.updatedAt || r.createdAt || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    if (!summary.byDate[day]) summary.byDate[day] = { count: 0, total: 0 };
    summary.byDate[day].count += 1;
    summary.byDate[day].total = roundMoney(summary.byDate[day].total + total);

    if (Array.isArray(r.parts)) {
      for (const p of r.parts) {
        const qty = Number(p.qty || 1);
        summary.totalPartsUnits += qty;
        const pName = String(p.part || '').trim();
        if (pName) {
          const k = pName.toLowerCase();
          const prev = partsMap.get(k) || { name: pName, qty: 0, value: 0, count: 0 };
          prev.qty += qty;
          prev.value = roundMoney(prev.value + Number(p.extended || 0));
          prev.count += 1;
          partsMap.set(k, prev);
        }
      }
    }
  }

  summary.totalRevenue = roundMoney(summary.totalRevenue);
  summary.totalPartsValue = roundMoney(summary.totalPartsValue);
  summary.totalDiagFees = roundMoney(summary.totalDiagFees);
  summary.totalServiceCharges = roundMoney(summary.totalServiceCharges);
  summary.totalRmaCredit = roundMoney(summary.totalRmaCredit);
  summary.avgTicketValue = records.length ? roundMoney(summary.totalRevenue / records.length) : 0;
  summary.topParts = Array.from(partsMap.values())
    .sort((a, b) => b.value - a.value || b.qty - a.qty)
    .slice(0, 15);

  return summary;
}

function upsertStoreRecords(rawItems) {
  const list = Array.isArray(rawItems) ? rawItems : [rawItems];
  const store = readRecordsStore();
  const saved = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const probe = normalizeRecordPayload(item, null);
    const replaceKey = String(item.replaceRecordKey || '').trim();
    let idx = store.records.findIndex(
      (r) => (probe.id && r.id === probe.id) || (probe.recordKey && r.recordKey === probe.recordKey)
    );
    if (idx < 0 && replaceKey) {
      idx = store.records.findIndex((r) => r.recordKey === replaceKey || r.id === replaceKey);
    }
    const existingRec = idx >= 0 ? store.records[idx] : null;
    const merged = normalizeRecordPayload(item, existingRec);
    if (idx >= 0) {
      store.records[idx] = merged;
      if (replaceKey && replaceKey !== merged.recordKey) {
        store.records = store.records.filter((r, i) => i === idx || r.recordKey !== replaceKey);
      }
    } else {
      store.records.unshift(merged);
    }
    if (merged.loggedBy && !store.profile.myName) {
      store.profile = { myName: merged.loggedBy, updatedAt: new Date().toISOString() };
    }
    saved.push(merged);
  }

  const nextStore = writeRecordsStore(store);
  const summary = summarizeStoreRecords(nextStore.records);
  broadcast({
    type: 'records:update',
    totalRecords: nextStore.records.length,
    updatedAt: nextStore.updatedAt,
  });
  return { store: nextStore, saved, summary };
}

function csvCell(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function buildRecordsCsv(records) {
  const header = [
    'UpdatedAt',
    'TicketID',
    'Mode',
    'CustomerOrSystem',
    'Branch',
    'ToBranch',
    'Transfer',
    'DiagPaid',
    'ItemChecked',
    'TransferToServiceCenter',
    'TechAssigned',
    'LoggedBy',
    'Category',
    'Device',
    'Serial',
    'RMANumber',
    'RMAStatus',
    'RMAType',
    'Vendor',
    'Invoice',
    'TrackingNumber',
    'CreditAmount_TTD',
    'PartsCount',
    'PartsTotal_TTD',
    'DiagFee_TTD',
    'ServiceCharge_TTD',
    'Total_TTD',
    'Action',
    'PartsSummary',
    'Notes',
  ];
  const rows = [header.map(csvCell).join(',')];
  for (const r of records) {
    const partsSummary = Array.isArray(r.parts)
      ? r.parts.map((p) => `${p.part || 'Part'} x${p.qty} (${p.serial})`).join('; ')
      : '';
    const checkLabel = (v) => (v === 'yes' ? 'Yes' : v === 'no' ? 'No' : 'Blank');
    rows.push(
      [
        r.updatedAt,
        r.ticketId,
        r.mode,
        r.mode === 'stock' ? r.device || r.buildType : r.customer,
        r.branch,
        r.toBranch,
        r.transferActive ? 'Yes' : 'No',
        checkLabel(r.diagPaidCheck),
        checkLabel(r.itemCheckedCheck),
        checkLabel(r.transferServiceCheck),
        r.techAssigned,
        r.loggedBy || '',
        r.category,
        r.device,
        r.serial,
        r.rmaNumber || '',
        r.rmaStatus || '',
        r.rmaType || '',
        r.vendor || '',
        r.invoice || '',
        r.trackingNumber || '',
        Number(r.creditAmount || 0).toFixed(2),
        r.partsCount,
        Number(r.partsTotal || 0).toFixed(2),
        Number(r.diagnosticFee || 0).toFixed(2),
        Number(r.serviceCharge || 0).toFixed(2),
        Number(r.ticketTotal || 0).toFixed(2),
        r.action,
        partsSummary,
        r.description || r.workDone || r.chargeNote || '',
      ]
        .map(csvCell)
        .join(',')
    );
  }
  return rows.join('\r\n');
}

// ============================================================
// Zero-Dependency OOXML (.xlsx) Export with Embedded Chart.js PNGs
// ============================================================
const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32Buf(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function createZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const now = new Date();
  const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
  const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

  for (const entry of entries) {
    const nameBuf = Buffer.from(String(entry.name), 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data || ''), 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf, { level: 6 });
    const crc = crc32Buf(rawBuf);

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0x0800, 6);
    localHdr.writeUInt16LE(8, 8);
    localHdr.writeUInt16LE(dosTime, 10);
    localHdr.writeUInt16LE(dosDate, 12);
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(compBuf.length, 18);
    localHdr.writeUInt32LE(rawBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);
    localParts.push(localHdr, nameBuf, compBuf);

    const centralHdr = Buffer.alloc(46);
    centralHdr.writeUInt32LE(0x02014b50, 0);
    centralHdr.writeUInt16LE(20, 4);
    centralHdr.writeUInt16LE(20, 6);
    centralHdr.writeUInt16LE(0x0800, 8);
    centralHdr.writeUInt16LE(8, 10);
    centralHdr.writeUInt16LE(dosTime, 12);
    centralHdr.writeUInt16LE(dosDate, 14);
    centralHdr.writeUInt32LE(crc, 16);
    centralHdr.writeUInt32LE(compBuf.length, 20);
    centralHdr.writeUInt32LE(rawBuf.length, 24);
    centralHdr.writeUInt16LE(nameBuf.length, 28);
    centralHdr.writeUInt16LE(0, 30);
    centralHdr.writeUInt16LE(0, 32);
    centralHdr.writeUInt16LE(0, 34);
    centralHdr.writeUInt16LE(0, 36);
    centralHdr.writeUInt32LE(0, 38);
    centralHdr.writeUInt32LE(offset, 42);
    centralParts.push(centralHdr, nameBuf);

    offset += localHdr.length + nameBuf.length + compBuf.length;
  }

  const centralSize = centralParts.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function xmlEsc(val) {
  return String(val ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xlsxColName(idx) {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function buildWorksheetXml(rows, opts = {}) {
  const colWidths = Array.isArray(opts.colWidths) ? opts.colWidths : [];
  const headerRows = new Set(Array.isArray(opts.headerRows) ? opts.headerRows : []);
  const moneyCols = new Set(Array.isArray(opts.moneyCols) ? opts.moneyCols : []);
  const titleRows = new Set(Array.isArray(opts.titleRows) ? opts.titleRows : []);

  let colsXml = '';
  if (colWidths.length) {
    colsXml = '<cols>' + colWidths.map((w, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>';
  }

  let sheetDataXml = '<sheetData>';
  for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
    const row = Array.isArray(rows[rIdx]) ? rows[rIdx] : [];
    const rNum = rIdx + 1;
    const isHdr = headerRows.has(rIdx);
    const isTitle = titleRows.has(rIdx);
    const htAttr = isTitle ? ' ht="22" customHeight="1"' : isHdr ? ' ht="20" customHeight="1"' : '';
    let cellsXml = '';
    for (let cIdx = 0; cIdx < row.length; cIdx += 1) {
      const cellVal = row[cIdx];
      if (cellVal === null || cellVal === undefined || cellVal === '') continue;
      const ref = `${xlsxColName(cIdx)}${rNum}`;
      const isMoney = !isHdr && !isTitle && moneyCols.has(cIdx);
      const styleId = isTitle ? 3 : isHdr ? 1 : isMoney ? 2 : 0;
      const styleAttr = styleId ? ` s="${styleId}"` : '';
      if (typeof cellVal === 'number' && Number.isFinite(cellVal)) {
        cellsXml += `<c r="${ref}"${styleAttr}><v>${cellVal}</v></c>`;
      } else {
        cellsXml += `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${xmlEsc(cellVal)}</t></is></c>`;
      }
    }
    sheetDataXml += `<row r="${rNum}"${htAttr}>${cellsXml}</row>`;
  }
  sheetDataXml += '</sheetData>';

  const drawingXml = opts.hasDrawing ? '<drawing r:id="rId1"/>' : '';
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheetViews><sheetView workbookViewId="0"/></sheetViews>' +
    colsXml +
    sheetDataXml +
    drawingXml +
    '</worksheet>'
  );
}

function decodePngDataUrl(dataUrl) {
  const str = String(dataUrl || '');
  const m = str.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return null;
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { buf, width: width || 720, height: height || 360 };
}

function buildXlsxDrawingXml(images) {
  const anchors = images.map((img, idx) => {
    const colStart = (idx % 2) === 0 ? 4 : 12; // Col E and Col M next to summary KPIs
    const rowStart = 1 + Math.floor(idx / 2) * 20;
    const spanCols = 7;
    const spanRows = 18;
    const colEnd = colStart + spanCols;
    const rowEnd = rowStart + spanRows;
    const rId = `rId${idx + 1}`;
    const name = xmlEsc(img.title || `Chart ${idx + 1}`);
    return (
      '<xdr:twoCellAnchor editAs="oneCell">' +
        `<xdr:from><xdr:col>${colStart}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${rowStart}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>` +
        `<xdr:to><xdr:col>${colEnd}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${rowEnd}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>` +
        '<xdr:pic>' +
          '<xdr:nvPicPr>' +
            `<xdr:cNvPr id="${idx + 2}" name="${name}"/>` +
            '<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr>' +
          '</xdr:nvPicPr>' +
          '<xdr:blipFill>' +
            `<a:blip r:embed="${rId}"/>` +
            '<a:stretch><a:fillRect/></a:stretch>' +
          '</xdr:blipFill>' +
          '<xdr:spPr>' +
            '<a:xfrm><a:off x="0" y="0"/><a:ext cx="5400000" cy="2800000"/></a:xfrm>' +
            '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>' +
          '</xdr:spPr>' +
        '</xdr:pic>' +
        '<xdr:clientData/>' +
      '</xdr:twoCellAnchor>'
    );
  }).join('');

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    anchors +
    '</xdr:wsDr>'
  );
}

function buildRecordsXlsxBuffer({ records, summary, chartImages = [], filters = {} }) {
  const validImages = [];
  for (let i = 0; i < chartImages.length; i += 1) {
    const item = chartImages[i];
    if (!item || typeof item !== 'object') continue;
    const decoded = decodePngDataUrl(item.dataUrl);
    if (decoded) {
      validImages.push({
        fileName: `chart${validImages.length + 1}.png`,
        title: String(item.title || `Chart ${validImages.length + 1}`),
        buf: decoded.buf,
      });
    }
  }

  const checkLabel = (v) => (v === 'yes' ? 'Yes' : v === 'no' ? 'No' : 'Blank');

  // Sheet 1: Summary & Charts
  const summaryRows = [
    ['The Wizz Computers Ltd — Analytics & RMA Workbook', `Generated ${new Date().toLocaleString()}`],
    [],
    ['Metric / KPI', 'Value', 'Notes'],
    ['Total Logged Records', Number(summary.totalCount || 0), 'Filtered view'],
    ['Customer Tickets', Number(summary.customerCount || 0), 'Repair / Service tickets'],
    ['Customer Builds', Number(summary.buildCount || 0), 'Custom build tickets'],
    ['From Stock Builds', Number(summary.stockCount || 0), 'Stock inventory builds'],
    ['RMA Records', Number(summary.rmaCount || 0), `${summary.rmaOpenCount || 0} open · ${summary.rmaResolvedCount || 0} resolved`],
    ['Inter-Branch Transfers (ATT)', Number(summary.transferCount || 0), 'Active ATT transfers'],
    ['Total Revenue (TT$)', Number(summary.totalRevenue || 0), 'All filtered records'],
    ['Parts Installed Value (TT$)', Number(summary.totalPartsValue || 0), `${summary.totalPartsUnits || 0} units logged`],
    ['Diagnostic Fees (TT$)', Number(summary.totalDiagFees || 0), ''],
    ['Service Charges (TT$)', Number(summary.totalServiceCharges || 0), ''],
    ['RMA Credit / Value (TT$)', Number(summary.totalRmaCredit || 0), 'Across RMA entries'],
    ['Average Ticket Value (TT$)', Number(summary.avgTicketValue || 0), ''],
    [],
    ['Branch Breakdown', 'Entries', 'Revenue (TT$)'],
  ];
  const s1TitleRows = [0, 16];
  const s1HeaderRows = [2, 16];
  for (const [br, st] of Object.entries(summary.byBranch || {}).sort((a, b) => b[1].total - a[1].total)) {
    summaryRows.push([br, Number(st.count || 0), Number(st.total || 0)]);
  }
  summaryRows.push([]);
  const rmaBreakdownTitleIdx = summaryRows.length;
  s1HeaderRows.push(rmaBreakdownTitleIdx);
  summaryRows.push(['RMA Status Breakdown', 'Count', 'Credit (TT$)']);
  for (const [stName, stObj] of Object.entries(summary.byRmaStatus || {})) {
    summaryRows.push([stName, Number(stObj.count || 0), Number(stObj.credit || 0)]);
  }
  summaryRows.push([]);
  summaryRows.push(['Chart Note', validImages.length ? `${validImages.length} live Chart.js image(s) embedded to the right (Cols E–S).` : 'Open /report dashboard and click Export XLSX (Charts) to embed live Chart.js images.']);

  const sheet1Xml = buildWorksheetXml(summaryRows, {
    colWidths: [34, 18, 22, 4, 14, 14, 14, 14, 14, 14, 14, 4, 14, 14, 14, 14, 14, 14, 14],
    headerRows: s1HeaderRows,
    titleRows: s1TitleRows,
    moneyCols: [1, 2],
    hasDrawing: validImages.length > 0,
  });

  // Sheet 2: All Records
  const allRows = [
    [
      'Updated At', 'Ticket ID', 'Mode', 'Customer / System', 'Phone', 'Branch', 'To Branch',
      'Transfer', 'Diag Paid', 'Item Checked', 'Transfer Service Ctr', 'Tech Assigned', 'Logged By',
      'Category', 'Device', 'Serial', 'RMA #', 'RMA Status', 'Vendor', 'Credit (TT$)',
      'Parts Count', 'Parts Total (TT$)', 'Diag Fee (TT$)', 'Service Charge (TT$)', 'Total (TT$)', 'Action', 'Notes',
    ],
  ];
  for (const r of records) {
    allRows.push([
      r.updatedAt,
      r.ticketId,
      r.mode,
      r.mode === 'stock' ? r.device || r.buildType || 'Stock Build' : r.customer,
      r.phone || '',
      r.branch,
      r.toBranch || '',
      r.transferActive ? 'Yes' : 'No',
      checkLabel(r.diagPaidCheck),
      checkLabel(r.itemCheckedCheck),
      checkLabel(r.transferServiceCheck),
      r.techAssigned,
      r.loggedBy || '',
      r.category,
      r.device || '',
      r.serial || 'N/A',
      r.rmaNumber || '',
      r.rmaStatus || '',
      r.vendor || '',
      Number(r.creditAmount || 0),
      Number(r.partsCount || 0),
      Number(r.partsTotal || 0),
      Number(r.diagnosticFee || 0),
      Number(r.serviceCharge || 0),
      Number(r.ticketTotal || 0),
      r.action || '',
      r.description || r.workDone || r.chargeNote || '',
    ]);
  }
  const sheet2Xml = buildWorksheetXml(allRows, {
    colWidths: [22, 16, 12, 24, 15, 16, 16, 10, 11, 13, 18, 18, 16, 20, 24, 18, 16, 16, 18, 14, 12, 16, 14, 16, 15, 14, 34],
    headerRows: [0],
    moneyCols: [19, 21, 22, 23, 24],
  });

  // Sheet 3: RMA Section
  const rmaList = records.filter((r) => r.mode === 'rma' || Boolean(r.rmaNumber));
  const rmaRows = [
    [
      'RMA Number', 'Ticket ID', 'RMA Status', 'RMA Type', 'Vendor / Supplier', 'Customer', 'Phone',
      'Device / Part', 'Serial #', 'Replacement S/N', 'Invoice #', 'Purchase Date', 'Tracking #',
      'Credit / Value (TT$)', 'Branch', 'Tech Assigned', 'Updated At', 'Issue / Notes',
    ],
  ];
  for (const r of rmaList) {
    rmaRows.push([
      r.rmaNumber || r.ticketId,
      r.ticketId,
      r.rmaStatus || 'Pending',
      r.rmaType || 'Warranty Replacement',
      r.vendor || '',
      r.customer || '',
      r.phone || '',
      r.device || '',
      r.serial || 'N/A',
      r.replacementSerial || '',
      r.invoice || '',
      r.purchaseDate || '',
      r.trackingNumber || '',
      Number(r.creditAmount || r.ticketTotal || 0),
      r.branch || '',
      r.techAssigned || '',
      r.updatedAt || '',
      r.description || r.workDone || r.chargeNote || '',
    ]);
  }
  const sheet3Xml = buildWorksheetXml(rmaRows, {
    colWidths: [18, 16, 18, 22, 22, 22, 15, 24, 18, 18, 16, 14, 18, 16, 16, 18, 22, 34],
    headerRows: [0],
    moneyCols: [13],
  });

  // Sheet 4: Parts Breakdown
  const partsRows = [
    ['Top Parts Installed / Replaced (Aggregated)', 'Quantity', 'Records Used', 'Total Value (TT$)'],
  ];
  for (const p of summary.topParts || []) {
    partsRows.push([p.name, Number(p.qty || 0), Number(p.count || 0), Number(p.value || 0)]);
  }
  partsRows.push([]);
  const itemHeaderIdx = partsRows.length;
  partsRows.push(['Ticket ID', 'Mode', 'Part Description', 'Serial #', 'Qty', 'Unit Price (TT$)', 'Extended (TT$)']);
  for (const r of records) {
    if (!Array.isArray(r.parts)) continue;
    for (const p of r.parts) {
      partsRows.push([
        r.ticketId,
        r.mode,
        p.part || '',
        p.serial || 'N/A',
        Number(p.qty || 1),
        Number(p.price || 0),
        Number(p.extended || 0),
      ]);
    }
  }
  const sheet4Xml = buildWorksheetXml(partsRows, {
    colWidths: [34, 14, 28, 20, 10, 18, 18],
    headerRows: [0, itemHeaderIdx],
    moneyCols: [3, 5, 6],
  });

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;TT$&quot; #,##0.00"/></numFmts>' +
      '<fonts count="3">' +
        '<font><sz val="11"/><name val="Calibri"/></font>' +
        '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>' +
        '<font><b/><sz val="13"/><color rgb="FF0F172A"/><name val="Calibri"/></font>' +
      '</fonts>' +
      '<fills count="4">' +
        '<fill><patternFill patternType="none"/></fill>' +
        '<fill><patternFill patternType="gray125"/></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>' +
      '</fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="4">' +
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
        '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
        '<xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
      '</cellXfs>' +
    '</styleSheet>';

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Default Extension="png" ContentType="image/png"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet4.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      (validImages.length ? '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' : '') +
    '</Types>';

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets>' +
        '<sheet name="Summary &amp; Charts" sheetId="1" r:id="rId1"/>' +
        '<sheet name="All Records" sheetId="2" r:id="rId2"/>' +
        '<sheet name="RMA Section" sheetId="3" r:id="rId3"/>' +
        '<sheet name="Parts Breakdown" sheetId="4" r:id="rId4"/>' +
      '</sheets>' +
    '</workbook>';

  const workbookRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>' +
      '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet4.xml"/>' +
      '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  const entries = [
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: rootRelsXml },
    { name: 'xl/workbook.xml', data: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRelsXml },
    { name: 'xl/styles.xml', data: stylesXml },
    { name: 'xl/worksheets/sheet1.xml', data: sheet1Xml },
    { name: 'xl/worksheets/sheet2.xml', data: sheet2Xml },
    { name: 'xl/worksheets/sheet3.xml', data: sheet3Xml },
    { name: 'xl/worksheets/sheet4.xml', data: sheet4Xml },
  ];

  if (validImages.length) {
    const sheet1RelsXml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>' +
      '</Relationships>';
    const drawingRelsXml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        validImages.map((img, idx) => `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${img.fileName}"/>`).join('') +
      '</Relationships>';
    entries.push(
      { name: 'xl/worksheets/_rels/sheet1.xml.rels', data: sheet1RelsXml },
      { name: 'xl/drawings/drawing1.xml', data: buildXlsxDrawingXml(validImages) },
      { name: 'xl/drawings/_rels/drawing1.xml.rels', data: drawingRelsXml },
      ...validImages.map((img) => ({ name: `xl/media/${img.fileName}`, data: img.buf }))
    );
  }

  return createZipBuffer(entries);
}

function getReportPageHtml(port) {
  const safePath = String(activeRecordsStorePath || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>The Wizz Computers · Ticket, Stock &amp; RMA Report (Chart.js)</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800;900&display=swap" />
<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js"></script>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'Montserrat', system-ui, -apple-system, 'Segoe UI', sans-serif; background: #f8fafc; color: #0f172a; }
  header { background: #ffffff; border-bottom: 1px solid #e2e8f0; padding: 14px 20px; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; position: sticky; top: 0; z-index: 20; }
  h1 { margin: 0; font-size: 16px; font-weight: 700; letter-spacing: -0.01em; }
  .meta-line { font-size: 12px; color: #475569; font-family: ui-monospace, monospace; margin-top: 2px; word-break: break-all; }
  .status-ok { color: #047857; font-weight: 600; }
  .header-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .btn { min-height: 34px; padding: 6px 12px; border-radius: 8px; border: 1px solid #cbd5e1; background: #ffffff; color: #0f172a; font-size: 12px; font-weight: 600; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
  .btn:hover { background: #f1f5f9; }
  .btn.dark { background: #0f172a; color: #ffffff; border-color: #0f172a; }
  .btn.dark:hover { background: #1e293b; }
  .btn.purple { background: #7c3aed; color: #ffffff; border-color: #6d28d9; }
  .btn.purple:hover { background: #6d28d9; }
  .btn.emerald { background: #047857; color: #ffffff; border-color: #065f46; }
  .btn.emerald:hover { background: #065f46; }
  .btn.danger { color: #b91c1c; border-color: #fecaca; background: #fef2f2; }
  .btn.danger:hover { background: #fee2e2; }
  main { max-width: 1380px; margin: 0 auto; padding: 20px 20px 40px; display: flex; flex-direction: column; gap: 18px; }
  .filters-card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 16px; display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; align-items: end; }
  .f-field { display: flex; flex-direction: column; gap: 5px; font-size: 11.5px; font-weight: 700; color: #475569; }
  .f-field input, .f-field select, .f-field textarea { min-height: 40px; padding: 0 12px; border: 1px solid #cbd5e1; border-radius: 8px; font-family: 'Montserrat', system-ui, -apple-system, 'Segoe UI', sans-serif; font-size: 15px; font-weight: 700; color: #0f172a; background: #ffffff; letter-spacing: 0.01em; }
  .f-field textarea { padding: 9px 12px; min-height: 76px; resize: vertical; }
  .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
  .kpi-card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 16px; display: flex; flex-direction: column; gap: 4px; }
  .kpi-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #64748b; }
  .kpi-val { font-size: 22px; font-weight: 800; color: #0f172a; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }
  .kpi-sub { font-size: 11.5px; color: #475569; font-variant-numeric: tabular-nums; }
  .charts-grid { display: grid; grid-template-columns: repeat(12, 1fr); gap: 14px; }
  .chart-card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
  .span-8 { grid-column: span 8; }
  .span-4 { grid-column: span 4; }
  .span-6 { grid-column: span 6; }
  .span-12 { grid-column: span 12; }
  @media (max-width: 980px) { .span-8, .span-4, .span-6 { grid-column: span 12; } }
  .card-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .card-title { font-size: 13.5px; font-weight: 700; color: #0f172a; }
  .card-sub { font-size: 11.5px; color: #64748b; }
  .chart-wrap { position: relative; height: 270px; width: 100%; }
  .chart-wrap.tall { height: 295px; }
  .offline-banner { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; border-radius: 10px; padding: 10px 14px; font-size: 12.5px; display: none; }
  .table-card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; }
  .rma-section-card { background: #ffffff; border: 1px solid #ddd6fe; border-radius: 12px; overflow: hidden; box-shadow: 0 2px 12px rgba(109, 40, 217, 0.05); }
  .rma-head-bar { padding: 14px 16px; border-bottom: 1px solid #ede9fe; background: linear-gradient(90deg, #f5f3ff 0%, #ffffff 70%); display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; }
  .rma-inner { padding: 14px 16px; display: flex; flex-direction: column; gap: 14px; }
  .table-head-bar { padding: 14px 16px; border-bottom: 1px solid #e2e8f0; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; }
  .table-scroll { overflow-x: auto; max-height: 540px; }
  table { width: 100%; border-collapse: collapse; text-align: left; font-size: 13.5px; }
  th { position: sticky; top: 0; background: #f8fafc; z-index: 5; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; color: #475569; padding: 10px 12px; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
  td { padding: 10px 12px; border-bottom: 1px solid #f1f5f9; vertical-align: top; color: #0f172a; font-family: 'Montserrat', system-ui, sans-serif; font-size: 13.5px; font-weight: 700; }
  tr:hover td { background: #f8fafc; }
  .mono { font-family: 'Montserrat', ui-monospace, monospace; font-variant-numeric: tabular-nums; font-weight: 800; }
  .mode-tag { display: inline-block; padding: 2px 7px; border-radius: 5px; font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em; }
  .mode-customer { background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; }
  .mode-build { background: #fef3c7; color: #b45309; border: 1px solid #fde68a; }
  .mode-stock { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
  .mode-rma { background: #f5f3ff; color: #6d28d9; border: 1px solid #ddd6fe; }
  .row-actions { display: flex; gap: 6px; white-space: nowrap; }
  .row-btn { padding: 4px 8px; font-size: 11px; border-radius: 6px; border: 1px solid #cbd5e1; background: #ffffff; cursor: pointer; font-weight: 600; color: #0f172a; }
  .row-btn:hover { background: #f1f5f9; }
  .row-btn.del { color: #b91c1c; border-color: #fecaca; }
  .row-btn.del:hover { background: #fee2e2; }
  .empty-state { padding: 36px 20px; text-align: center; color: #64748b; font-size: 13px; }
  .modal { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.72); display: none; align-items: center; justify-content: center; padding: 20px; z-index: 60; }
  .modal.open { display: flex; }
  .modal-card { background: #ffffff; border-radius: 14px; max-width: 780px; width: 100%; max-height: 88vh; display: flex; flex-direction: column; overflow: hidden; border: 1px solid #e2e8f0; }
  .modal-head { padding: 14px 16px; border-bottom: 1px solid #e2e8f0; display: flex; justify-content: space-between; align-items: center; gap: 10px; }
  .modal-body { padding: 16px; overflow: auto; }
  .modal-body pre { margin: 0; font-family: ui-monospace, monospace; font-size: 12px; background: #0f172a; color: #e2e8f0; padding: 14px; border-radius: 10px; overflow: auto; }
  .rma-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  @media (max-width: 640px) { .rma-form-grid { grid-template-columns: 1fr; } }
  .rma-form-span2 { grid-column: span 2; }
  @media (max-width: 640px) { .rma-form-span2 { grid-column: span 1; } }
  .status-sel { min-height: 34px; padding: 5px 10px; border-radius: 6px; border: 1px solid #ddd6fe; background: #f5f3ff; color: #5b21b6; font-family: 'Montserrat', system-ui, sans-serif; font-size: 13.5px; font-weight: 800; cursor: pointer; }
</style>
</head>
<body>
  <header>
    <div>
      <h1>The Wizz Computers · Ticket, Stock &amp; RMA Analytics Report</h1>
      <div class="meta-line">
        <span id="liveState" class="status-ok">Live Bridge :${port}</span>
        <span> · JSON File: </span>
        <span id="storePathLabel">${safePath}</span>
      </div>
    </div>
    <div class="header-actions">
      <button type="button" class="btn purple" id="openRmaPopupBtn">+ New RMA (Popup)</button>
      <button type="button" class="btn emerald" id="exportXlsxBtn">Export XLSX (Charts)</button>
      <label class="btn" style="margin:0;">
        Import JSON
        <input id="importJsonInput" type="file" accept=".json,application/json" multiple hidden />
      </label>
      <a class="btn" id="exportCsvLink" href="/api/export.csv" download="wizz-report.csv">Export CSV</a>
      <a class="btn" href="/api/export.json" download="wizz-records-export.json">Download JSON</a>
      <button type="button" class="btn" id="refreshBtn">Refresh</button>
      <a class="btn dark" href="/qr">Phone QR Page</a>
    </div>
  </header>

  <main>
    <div id="chartOfflineBanner" class="offline-banner">
      Chart.js CDN could not load (offline or blocked network). All KPI totals, RMA tracking, JSON records, and XLSX/CSV/JSON exports remain active below.
    </div>

    <section class="filters-card">
      <label class="f-field">Mode
        <select id="fMode">
          <option value="all">All Modes</option>
          <option value="customer">Customer Ticket</option>
          <option value="build">Customer Build</option>
          <option value="stock">From Stock</option>
          <option value="rma">RMA Section</option>
        </select>
      </label>
      <label class="f-field">Branch
        <select id="fBranch"><option value="all">All Branches</option></select>
      </label>
      <label class="f-field">Technician
        <select id="fTech"><option value="all">All Technicians</option></select>
      </label>
      <label class="f-field">Name Scope
        <select id="fScope">
          <option value="all">All Records</option>
          <option value="assigned-or-me">Tech or My Name</option>
          <option value="mine">My Tickets Only</option>
        </select>
      </label>
      <label class="f-field">My Name (Sync)
        <input id="fMyName" type="text" placeholder="e.g. Steven Broderick" />
      </label>
      <label class="f-field">From Date
        <input id="fFrom" type="date" />
      </label>
      <label class="f-field">To Date
        <input id="fTo" type="date" />
      </label>
      <label class="f-field">Search Keyword
        <input id="fSearch" type="search" placeholder="Ticket ID, RMA #, customer, vendor, serial..." />
      </label>
      <div style="display:flex;gap:8px;">
        <button type="button" class="btn" id="clearFiltersBtn">Reset Filters</button>
      </div>
    </section>

    <section class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Logged Entries</div>
        <div class="kpi-val" id="kTotal">0</div>
        <div class="kpi-sub" id="kModes">0 ticket · 0 build · 0 stock · 0 rma</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total Value / Revenue</div>
        <div class="kpi-val" id="kRevenue">TT$ 0.00</div>
        <div class="kpi-sub" id="kFees">Diag: TT$ 0.00 · Service: TT$ 0.00</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Parts Installed Value</div>
        <div class="kpi-val" id="kPartsVal">TT$ 0.00</div>
        <div class="kpi-sub" id="kPartsUnits">0 part units logged</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Average Entry Value</div>
        <div class="kpi-val" id="kAvg">TT$ 0.00</div>
        <div class="kpi-sub" id="kTransfers">0 inter-branch ATT transfers</div>
      </div>
    </section>

    <section class="charts-grid">
      <div class="chart-card span-8">
        <div class="card-head">
          <div>
            <div class="card-title">Daily Activity &amp; Revenue Trend</div>
            <div class="card-sub">Entry count vs daily TT$ total</div>
          </div>
        </div>
        <div class="chart-wrap tall"><canvas id="chartDaily"></canvas></div>
      </div>

      <div class="chart-card span-4">
        <div class="card-head">
          <div>
            <div class="card-title">Ticket Mode Mix</div>
            <div class="card-sub">Customer Ticket vs Build vs From Stock vs RMA</div>
          </div>
        </div>
        <div class="chart-wrap tall"><canvas id="chartMode"></canvas></div>
      </div>

      <div class="chart-card span-6">
        <div class="card-head">
          <div>
            <div class="card-title">Revenue &amp; Volume by Branch</div>
            <div class="card-sub">Logged totals grouped by origin branch</div>
          </div>
        </div>
        <div class="chart-wrap"><canvas id="chartBranch"></canvas></div>
      </div>

      <div class="chart-card span-6">
        <div class="card-head">
          <div>
            <div class="card-title">Technician Activity &amp; Totals</div>
            <div class="card-sub">Assigned technician volume and TT$ value</div>
          </div>
        </div>
        <div class="chart-wrap"><canvas id="chartTech"></canvas></div>
      </div>

      <div class="chart-card span-6">
        <div class="card-head">
          <div>
            <div class="card-title">Device Category Breakdown</div>
            <div class="card-sub">Volume by hardware / service category</div>
          </div>
        </div>
        <div class="chart-wrap"><canvas id="chartCategory"></canvas></div>
      </div>

      <div class="chart-card span-6">
        <div class="card-head">
          <div>
            <div class="card-title">Top Parts Installed / Replaced</div>
            <div class="card-sub">Ranked by total TT$ part value</div>
          </div>
        </div>
        <div class="table-scroll" style="max-height:270px;">
          <table>
            <thead>
              <tr><th>Part Description</th><th style="text-align:right;">Qty</th><th style="text-align:right;">Total Value</th></tr>
            </thead>
            <tbody id="topPartsBody"></tbody>
          </table>
        </div>
      </div>
    </section>

    <section id="rmaSection" class="rma-section-card">
      <div class="rma-head-bar">
        <div>
          <div class="card-title" style="color:#5b21b6;font-size:14.5px;">RMA Section &amp; Warranty Tracking (<span id="rmaSectionCount">0</span>)</div>
          <div class="card-sub">Synced live from CRM RMA Drawer &amp; Unified RMA Tab · Update statuses inline or via RMA Popup</div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
          <select id="fRmaStatus" class="status-sel" aria-label="Filter RMA Status">
            <option value="all">All RMA Statuses</option>
            <option value="Pending">Pending</option>
            <option value="Approved">Approved</option>
            <option value="Shipped to Vendor">Shipped to Vendor</option>
            <option value="In Transit">In Transit</option>
            <option value="Replaced">Replaced</option>
            <option value="Credited">Credited</option>
            <option value="Denied">Denied</option>
            <option value="Closed">Closed</option>
          </select>
          <button type="button" class="btn purple" id="rmaSectionNewBtn">+ Log RMA Entry</button>
        </div>
      </div>
      <div class="rma-inner">
        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-label">Total RMAs</div>
            <div class="kpi-val" id="kRmaTotal">0</div>
            <div class="kpi-sub">Entries flagged as RMA</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Open / In Transit</div>
            <div class="kpi-val" id="kRmaOpen">0</div>
            <div class="kpi-sub">Pending, Approved, Shipped</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Resolved / Closed</div>
            <div class="kpi-val" id="kRmaResolved">0</div>
            <div class="kpi-sub">Replaced, Credited, Denied, Closed</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Total RMA Credit / Value</div>
            <div class="kpi-val" id="kRmaCredit">TT$ 0.00</div>
            <div class="kpi-sub">Combined credit &amp; replacement value</div>
          </div>
        </div>

        <div class="charts-grid">
          <div class="chart-card span-6">
            <div class="card-head">
              <div>
                <div class="card-title">RMA Status Breakdown</div>
                <div class="card-sub">Live Chart.js RMA status distribution (included in XLSX export)</div>
              </div>
            </div>
            <div class="chart-wrap"><canvas id="chartRmaStatus"></canvas></div>
          </div>
          <div class="chart-card span-6">
            <div class="card-head">
              <div>
                <div class="card-title">RMA Breakdown by Vendor</div>
                <div class="card-sub">Count and credit value per supplier</div>
              </div>
            </div>
            <div class="table-scroll" style="max-height:270px;">
              <table>
                <thead>
                  <tr><th>Vendor / Supplier</th><th style="text-align:right;">RMAs</th><th style="text-align:right;">Credit Value</th></tr>
                </thead>
                <tbody id="rmaVendorBody"></tbody>
              </table>
            </div>
          </div>
        </div>

        <div class="table-scroll" style="border:1px solid #ede9fe;border-radius:10px;max-height:420px;">
          <table>
            <thead>
              <tr>
                <th>RMA #</th>
                <th>Ticket ID</th>
                <th>Status</th>
                <th>Type</th>
                <th>Vendor</th>
                <th>Customer / Device</th>
                <th>Tracking / Replacement S/N</th>
                <th style="text-align:right;">Credit (TT$)</th>
                <th>Branch / Tech</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody id="rmaTableBody"></tbody>
          </table>
        </div>
      </div>
    </section>

    <section class="table-card">
      <div class="table-head-bar">
        <div>
          <div class="card-title">All Logged JSON Records (<span id="tblCount">0</span>)</div>
          <div class="card-sub">Auto-synced on Ticket Open, Create, Print, PNG Export, WizzMail, RMA, or Stock Build &middot; Saved to local JSON</div>
        </div>
        <button type="button" class="btn danger" id="clearAllBtn">Clear All Records</button>
      </div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Updated</th>
              <th>ID</th>
              <th>Mode</th>
              <th>Customer / System</th>
              <th>Branch / ATT</th>
              <th>Checkboxes</th>
              <th>Tech</th>
              <th>Category / Device</th>
              <th>Parts</th>
              <th style="text-align:right;">Total (TT$)</th>
              <th>Action</th>
              <th>Inspect</th>
            </tr>
          </thead>
          <tbody id="recordsBody"></tbody>
        </table>
      </div>
    </section>
  </main>

  <div id="rmaModal" class="modal" role="dialog" aria-modal="true">
    <div class="modal-card">
      <div class="modal-head" style="background:#f5f3ff;">
        <strong id="rmaModalTitle" style="font-size:14px;color:#5b21b6;">Log / Edit RMA Entry</strong>
        <button type="button" class="btn dark" id="closeRmaModalBtn">Close</button>
      </div>
      <form id="rmaPopupForm" class="modal-body">
        <input type="hidden" id="rmaEditId" />
        <div class="rma-form-grid">
          <label class="f-field">Ticket ID
            <input id="rmaTicketId" type="text" placeholder="Auto-generated if blank" />
          </label>
          <label class="f-field">RMA Number
            <input id="rmaNumberInput" type="text" placeholder="e.g. RMA-2026-0412" required />
          </label>
          <label class="f-field">RMA Status
            <select id="rmaStatusInput">
              <option value="Pending">Pending</option>
              <option value="Approved">Approved</option>
              <option value="Shipped to Vendor">Shipped to Vendor</option>
              <option value="In Transit">In Transit</option>
              <option value="Replaced">Replaced</option>
              <option value="Credited">Credited</option>
              <option value="Denied">Denied</option>
              <option value="Closed">Closed</option>
            </select>
          </label>
          <label class="f-field">RMA Type
            <select id="rmaTypeInput">
              <option value="Warranty Replacement">Warranty Replacement</option>
              <option value="DOA / Defective">DOA / Defective</option>
              <option value="Vendor Credit">Vendor Credit</option>
              <option value="Manufacturer Repair">Manufacturer Repair</option>
              <option value="Customer Return">Customer Return</option>
            </select>
          </label>
          <label class="f-field">Vendor / Supplier
            <input id="rmaVendorInput" type="text" placeholder="e.g. ASUS / Ingram Micro / Amazon" />
          </label>
          <label class="f-field">Customer Name
            <input id="rmaCustomerInput" type="text" placeholder="Customer or Store Stock" />
          </label>
          <label class="f-field">Phone
            <input id="rmaPhoneInput" type="text" placeholder="e.g. 868-xxx-xxxx" />
          </label>
          <label class="f-field">Device / Item
            <input id="rmaDeviceInput" type="text" placeholder="Model / Part description" required />
          </label>
          <label class="f-field">Serial Number
            <input id="rmaSerialInput" type="text" placeholder="Original serial #" />
          </label>
          <label class="f-field">Replacement Serial #
            <input id="rmaReplacementSerialInput" type="text" placeholder="New S/N if replaced" />
          </label>
          <label class="f-field">Invoice / PO #
            <input id="rmaInvoiceInput" type="text" placeholder="Original invoice #" />
          </label>
          <label class="f-field">Purchase Date
            <input id="rmaPurchaseDateInput" type="date" />
          </label>
          <label class="f-field">Tracking Number
            <input id="rmaTrackingInput" type="text" placeholder="Courier tracking #" />
          </label>
          <label class="f-field">Credit / Claim Value (TT$)
            <input id="rmaCreditInput" type="number" step="0.01" min="0" placeholder="0.00" />
          </label>
          <label class="f-field">Origin Branch
            <input id="rmaBranchInput" type="text" placeholder="e.g. Port of Spain / Chaguanas" />
          </label>
          <label class="f-field">Tech Assigned
            <input id="rmaTechInput" type="text" placeholder="Technician name" />
          </label>
          <label class="f-field rma-form-span2">Failure Reason / Notes
            <textarea id="rmaNotesInput" placeholder="Describe defect, vendor instructions, accessories included..."></textarea>
          </label>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
          <button type="button" class="btn" id="cancelRmaModalBtn">Cancel</button>
          <button type="submit" class="btn purple" id="saveRmaBtn">Save RMA Record</button>
        </div>
      </form>
    </div>
  </div>

  <div id="jsonModal" class="modal" role="dialog" aria-modal="true">
    <div class="modal-card">
      <div class="modal-head">
        <strong id="jsonModalTitle" style="font-size:14px;">Record JSON</strong>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn" id="copyRecordJsonBtn">Copy JSON</button>
          <button type="button" class="btn dark" id="closeJsonModalBtn">Close</button>
        </div>
      </div>
      <div class="modal-body">
        <pre id="jsonModalPre"></pre>
      </div>
    </div>
  </div>

<script>
(() => {
  const fMode = document.getElementById('fMode');
  const fBranch = document.getElementById('fBranch');
  const fTech = document.getElementById('fTech');
  const fScope = document.getElementById('fScope');
  const fMyName = document.getElementById('fMyName');
  const fFrom = document.getElementById('fFrom');
  const fTo = document.getElementById('fTo');
  const fSearch = document.getElementById('fSearch');
  const fRmaStatus = document.getElementById('fRmaStatus');
  const clearFiltersBtn = document.getElementById('clearFiltersBtn');
  const refreshBtn = document.getElementById('refreshBtn');
  const clearAllBtn = document.getElementById('clearAllBtn');
  const importJsonInput = document.getElementById('importJsonInput');
  const exportXlsxBtn = document.getElementById('exportXlsxBtn');
  const exportCsvLink = document.getElementById('exportCsvLink');
  const liveStateEl = document.getElementById('liveState');
  const storePathLabel = document.getElementById('storePathLabel');
  const offlineBanner = document.getElementById('chartOfflineBanner');

  const jsonModal = document.getElementById('jsonModal');
  const jsonModalTitle = document.getElementById('jsonModalTitle');
  const jsonModalPre = document.getElementById('jsonModalPre');
  const copyRecordJsonBtn = document.getElementById('copyRecordJsonBtn');
  const closeJsonModalBtn = document.getElementById('closeJsonModalBtn');

  const rmaModal = document.getElementById('rmaModal');
  const rmaModalTitle = document.getElementById('rmaModalTitle');
  const rmaPopupForm = document.getElementById('rmaPopupForm');
  const openRmaPopupBtn = document.getElementById('openRmaPopupBtn');
  const rmaSectionNewBtn = document.getElementById('rmaSectionNewBtn');
  const closeRmaModalBtn = document.getElementById('closeRmaModalBtn');
  const cancelRmaModalBtn = document.getElementById('cancelRmaModalBtn');

  let allRecords = [];
  let filteredRecords = [];
  let currentSummary = null;
  const charts = {};

  function money(n) {
    return 'TT$ ' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function checkShort(label, val) {
    const t = val === 'yes' ? 'Y' : val === 'no' ? 'N' : '—';
    return label + ':' + t;
  }

  function populateSelectOptions(selectEl, values, defaultLabel) {
    const prev = selectEl.value;
    const uniq = Array.from(new Set(values.filter(Boolean))).sort();
    selectEl.innerHTML = '<option value="all">' + esc(defaultLabel) + '</option>';
    for (const v of uniq) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = v;
      selectEl.appendChild(o);
    }
    if (uniq.includes(prev)) selectEl.value = prev;
  }

  function buildFilterQueryObj() {
    const obj = {};
    if (fMode.value && fMode.value !== 'all') obj.mode = fMode.value;
    if (fBranch.value && fBranch.value !== 'all') obj.branch = fBranch.value;
    if (fTech.value && fTech.value !== 'all') obj.tech = fTech.value;
    if (fScope && fScope.value && fScope.value !== 'all') obj.scope = fScope.value;
    if (fMyName && fMyName.value.trim()) obj.myName = fMyName.value.trim();
    if (fFrom.value) obj.from = fFrom.value;
    if (fTo.value) obj.to = fTo.value;
    if (fSearch.value.trim()) obj.q = fSearch.value.trim();
    return obj;
  }

  function buildFilterQuery() {
    return new URLSearchParams(buildFilterQueryObj()).toString();
  }

  function destroyChart(key) {
    if (charts[key]) {
      try { charts[key].destroy(); } catch {}
      delete charts[key];
    }
  }

  function renderCharts(summary) {
    if (typeof window.Chart !== 'function') {
      offlineBanner.style.display = 'block';
      return;
    }
    offlineBanner.style.display = 'none';

    const dailyKeys = Object.keys(summary.byDate || {}).sort();
    destroyChart('daily');
    charts.daily = new window.Chart(document.getElementById('chartDaily'), {
      type: 'bar',
      data: {
        labels: dailyKeys.length ? dailyKeys : ['No Data'],
        datasets: [
          {
            label: 'Entries',
            data: dailyKeys.length ? dailyKeys.map((d) => summary.byDate[d].count) : [0],
            backgroundColor: '#0f172a',
            borderRadius: 5,
            yAxisID: 'y',
          },
          {
            label: 'Value (TT$)',
            type: 'line',
            data: dailyKeys.length ? dailyKeys.map((d) => summary.byDate[d].total) : [0],
            borderColor: '#0284c7',
            backgroundColor: 'rgba(2, 132, 199, 0.14)',
            tension: 0.25,
            fill: true,
            yAxisID: 'y1',
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { beginAtZero: true, ticks: { precision: 0 } },
          y1: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false } },
        },
      },
    });

    destroyChart('mode');
    charts.mode = new window.Chart(document.getElementById('chartMode'), {
      type: 'doughnut',
      data: {
        labels: ['Customer Ticket', 'Customer Build', 'From Stock', 'RMA'],
        datasets: [
          {
            data: [summary.customerCount || 0, summary.buildCount || 0, summary.stockCount || 0, summary.rmaCount || 0],
            backgroundColor: ['#2563eb', '#d97706', '#059669', '#7c3aed'],
            borderWidth: 2,
            borderColor: '#ffffff',
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom' } },
      },
    });

    const branchEntries = Object.entries(summary.byBranch || {}).sort((a, b) => b[1].total - a[1].total);
    destroyChart('branch');
    charts.branch = new window.Chart(document.getElementById('chartBranch'), {
      type: 'bar',
      data: {
        labels: branchEntries.length ? branchEntries.map((x) => x[0]) : ['None'],
        datasets: [
          {
            label: 'Total Value (TT$)',
            data: branchEntries.length ? branchEntries.map((x) => x[1].total) : [0],
            backgroundColor: '#0284c7',
            borderRadius: 5,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true } },
      },
    });

    const techEntries = Object.entries(summary.byTech || {}).sort((a, b) => b[1].total - a[1].total);
    destroyChart('tech');
    charts.tech = new window.Chart(document.getElementById('chartTech'), {
      type: 'bar',
      data: {
        labels: techEntries.length ? techEntries.map((x) => x[0]) : ['None'],
        datasets: [
          {
            label: 'Total Value (TT$)',
            data: techEntries.length ? techEntries.map((x) => x[1].total) : [0],
            backgroundColor: '#059669',
            borderRadius: 5,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true } },
      },
    });

    const catEntries = Object.entries(summary.byCategory || {}).sort((a, b) => b[1].count - a[1].count);
    destroyChart('category');
    charts.category = new window.Chart(document.getElementById('chartCategory'), {
      type: 'bar',
      data: {
        labels: catEntries.length ? catEntries.map((x) => x[0]) : ['None'],
        datasets: [
          {
            label: 'Entries',
            data: catEntries.length ? catEntries.map((x) => x[1].count) : [0],
            backgroundColor: '#4f46e5',
            borderRadius: 5,
          },
        ],
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { x: { beginAtZero: true, ticks: { precision: 0 } } },
      },
    });

    const rmaEntries = Object.entries(summary.byRmaStatus || {});
    destroyChart('rmaStatus');
    charts.rmaStatus = new window.Chart(document.getElementById('chartRmaStatus'), {
      type: 'doughnut',
      data: {
        labels: rmaEntries.length ? rmaEntries.map((x) => x[0]) : ['No RMAs'],
        datasets: [
          {
            data: rmaEntries.length ? rmaEntries.map((x) => x[1].count) : [0],
            backgroundColor: ['#7c3aed', '#2563eb', '#d97706', '#0284c7', '#059669', '#10b981', '#dc2626', '#475569'],
            borderWidth: 2,
            borderColor: '#ffffff',
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom' } },
      },
    });
  }

  function openRmaModal(rec = null) {
    document.getElementById('rmaEditId').value = rec ? (rec.id || '') : '';
    rmaModalTitle.textContent = rec ? ('Edit RMA · ' + (rec.rmaNumber || rec.ticketId || rec.id)) : 'New RMA Entry (Popup)';
    document.getElementById('rmaTicketId').value = rec ? (rec.ticketId || '') : '';
    document.getElementById('rmaNumberInput').value = rec ? (rec.rmaNumber || '') : '';
    document.getElementById('rmaStatusInput').value = rec && rec.rmaStatus ? rec.rmaStatus : 'Pending';
    document.getElementById('rmaTypeInput').value = rec && rec.rmaType ? rec.rmaType : 'Warranty Replacement';
    document.getElementById('rmaVendorInput').value = rec ? (rec.vendor || '') : '';
    document.getElementById('rmaCustomerInput').value = rec ? (rec.customer || '') : '';
    document.getElementById('rmaPhoneInput').value = rec ? (rec.phone || '') : '';
    document.getElementById('rmaDeviceInput').value = rec ? (rec.device || '') : '';
    document.getElementById('rmaSerialInput').value = rec ? (rec.serial && rec.serial !== 'N/A' ? rec.serial : '') : '';
    document.getElementById('rmaReplacementSerialInput').value = rec ? (rec.replacementSerial || '') : '';
    document.getElementById('rmaInvoiceInput').value = rec ? (rec.invoice || '') : '';
    document.getElementById('rmaPurchaseDateInput').value = rec ? (rec.purchaseDate || '') : '';
    document.getElementById('rmaTrackingInput').value = rec ? (rec.trackingNumber || '') : '';
    document.getElementById('rmaCreditInput').value = rec && rec.creditAmount ? String(rec.creditAmount) : '';
    document.getElementById('rmaBranchInput').value = rec ? (rec.branch !== 'Unspecified' ? rec.branch : '') : (fBranch.value !== 'all' ? fBranch.value : '');
    document.getElementById('rmaTechInput').value = rec ? (rec.techAssigned !== 'Unassigned' ? rec.techAssigned : '') : (fMyName.value.trim() || '');
    document.getElementById('rmaNotesInput').value = rec ? (rec.description || rec.workDone || '') : '';
    rmaModal.classList.add('open');
  }

  function renderRmaSection(records, summary) {
    const rmaBase = records.filter((r) => r.mode === 'rma' || Boolean(r.rmaNumber));
    const stFilter = fRmaStatus ? fRmaStatus.value : 'all';
    const rmaFiltered = stFilter && stFilter !== 'all'
      ? rmaBase.filter((r) => String(r.rmaStatus || 'Pending').toLowerCase() === stFilter.toLowerCase())
      : rmaBase;

    document.getElementById('rmaSectionCount').textContent = String(rmaFiltered.length);
    document.getElementById('kRmaTotal').textContent = String(summary.rmaCount || rmaBase.length || 0);
    document.getElementById('kRmaOpen').textContent = String(summary.rmaOpenCount || 0);
    document.getElementById('kRmaResolved').textContent = String(summary.rmaResolvedCount || 0);
    document.getElementById('kRmaCredit').textContent = money(summary.totalRmaCredit || 0);

    const vendorBody = document.getElementById('rmaVendorBody');
    const vendorEntries = Object.entries(summary.byVendor || {}).sort((a, b) => b[1].credit - a[1].credit || b[1].count - a[1].count);
    if (!vendorEntries.length) {
      vendorBody.innerHTML = '<tr><td colspan="3" class="empty-state">No vendor RMA data yet.</td></tr>';
    } else {
      vendorBody.innerHTML = vendorEntries.map(([v, st]) =>
        '<tr><td>' + esc(v) + '</td><td class="mono" style="text-align:right;">' + esc(st.count) + '</td><td class="mono" style="text-align:right;">' + esc(money(st.credit)) + '</td></tr>'
      ).join('');
    }

    const rmaTableBody = document.getElementById('rmaTableBody');
    if (!rmaFiltered.length) {
      rmaTableBody.innerHTML = '<tr><td colspan="10" class="empty-state">No RMA records match current filters. Click "+ New RMA (Popup)" or log one from CRM.</td></tr>';
      return;
    }

    const statuses = ['Pending', 'Approved', 'Shipped to Vendor', 'In Transit', 'Replaced', 'Credited', 'Denied', 'Closed'];
    rmaTableBody.innerHTML = rmaFiltered.map((r) => {
      const stVal = r.rmaStatus || 'Pending';
      const opts = statuses.map((s) => '<option value="' + esc(s) + '"' + (s.toLowerCase() === stVal.toLowerCase() ? ' selected' : '') + '>' + esc(s) + '</option>').join('');
      const trackParts = [];
      if (r.trackingNumber) trackParts.push('Trk: ' + r.trackingNumber);
      if (r.replacementSerial) trackParts.push('Rep S/N: ' + r.replacementSerial);
      const credVal = Number(r.creditAmount || r.ticketTotal || 0);
      return '<tr>' +
        '<td class="mono" style="font-weight:700;color:#5b21b6;">' + esc(r.rmaNumber || '—') + '</td>' +
        '<td class="mono">' + esc(r.ticketId) + '</td>' +
        '<td><select class="status-sel" data-rma-status-id="' + esc(r.id) + '">' + opts + '</select></td>' +
        '<td>' + esc(r.rmaType || 'Warranty Replacement') + '</td>' +
        '<td><strong>' + esc(r.vendor || '—') + '</strong>' + (r.invoice ? '<div class="mono" style="font-size:11px;color:#64748b;">Inv: ' + esc(r.invoice) + '</div>' : '') + '</td>' +
        '<td><div>' + esc(r.customer || '—') + '</div><div style="font-size:11px;color:#475569;">' + esc(r.device || '—') + (r.serial && r.serial !== 'N/A' ? ' · ' + esc(r.serial) : '') + '</div></td>' +
        '<td class="mono" style="font-size:11px;">' + (trackParts.length ? trackParts.map(esc).join('<br>') : '—') + '</td>' +
        '<td class="mono" style="text-align:right;font-weight:700;">' + esc(money(credVal)) + '</td>' +
        '<td><div>' + esc(r.branch) + '</div><div style="font-size:11px;color:#64748b;">' + esc(r.techAssigned) + '</div></td>' +
        '<td class="row-actions">' +
          '<button type="button" class="row-btn" data-rma-edit="' + esc(r.id) + '">Edit</button>' +
          '<button type="button" class="row-btn del" data-rec-del="' + esc(r.id) + '">Del</button>' +
        '</td>' +
      '</tr>';
    }).join('');

    rmaTableBody.querySelectorAll('[data-rma-status-id]').forEach((sel) => {
      sel.onchange = async () => {
        const id = sel.getAttribute('data-rma-status-id');
        const nextStatus = sel.value;
        await fetch('/api/records', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, rmaStatus: nextStatus }),
        });
        loadRecords();
      };
    });

    rmaTableBody.querySelectorAll('[data-rma-edit]').forEach((btn) => {
      btn.onclick = () => {
        const rec = filteredRecords.find((x) => x.id === btn.getAttribute('data-rma-edit'));
        if (rec) openRmaModal(rec);
      };
    });

    rmaTableBody.querySelectorAll('[data-rec-del]').forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.getAttribute('data-rec-del');
        if (!id) return;
        await fetch('/api/records?id=' + encodeURIComponent(id), { method: 'DELETE' });
        loadRecords();
      };
    });
  }

  function renderDashboard(data) {
    filteredRecords = Array.isArray(data.records) ? data.records : [];
    currentSummary = data.summary || {};
    if (data.filePath) storePathLabel.textContent = data.filePath;
    if (fMyName && document.activeElement !== fMyName && data.profile && data.profile.myName && !fMyName.value.trim()) {
      fMyName.value = data.profile.myName;
    }
    if (Array.isArray(data.branches) && Array.isArray(data.techs)) {
      populateSelectOptions(fBranch, data.branches, 'All Branches');
      populateSelectOptions(fTech, data.techs, 'All Technicians');
    }

    const qs = buildFilterQuery();
    if (exportCsvLink) exportCsvLink.href = '/api/export.csv' + (qs ? '?' + qs : '');

    document.getElementById('kTotal').textContent = String(currentSummary.totalCount || 0);
    document.getElementById('kModes').textContent =
      (currentSummary.customerCount || 0) + ' ticket · ' + (currentSummary.buildCount || 0) + ' build · ' + (currentSummary.stockCount || 0) + ' stock · ' + (currentSummary.rmaCount || 0) + ' rma';
    document.getElementById('kRevenue').textContent = money(currentSummary.totalRevenue);
    document.getElementById('kFees').textContent =
      'Diag: ' + money(currentSummary.totalDiagFees) + ' · Service: ' + money(currentSummary.totalServiceCharges);
    document.getElementById('kPartsVal').textContent = money(currentSummary.totalPartsValue);
    document.getElementById('kPartsUnits').textContent = (currentSummary.totalPartsUnits || 0) + ' part units logged';
    document.getElementById('kAvg').textContent = money(currentSummary.avgTicketValue);
    document.getElementById('kTransfers').textContent = (currentSummary.transferCount || 0) + ' inter-branch ATT transfers';

    const topPartsBody = document.getElementById('topPartsBody');
    const topParts = Array.isArray(currentSummary.topParts) ? currentSummary.topParts : [];
    if (!topParts.length) {
      topPartsBody.innerHTML = '<tr><td colspan="3" class="empty-state">No parts logged for current filters.</td></tr>';
    } else {
      topPartsBody.innerHTML = topParts.map((p) =>
        '<tr><td>' + esc(p.name) + '</td><td class="mono" style="text-align:right;">' + esc(p.qty) + '</td><td class="mono" style="text-align:right;">' + esc(money(p.value)) + '</td></tr>'
      ).join('');
    }

    document.getElementById('tblCount').textContent = String(filteredRecords.length);
    const recordsBody = document.getElementById('recordsBody');
    if (!filteredRecords.length) {
      recordsBody.innerHTML = '<tr><td colspan="12" class="empty-state">No records match these filters yet. Open or create a ticket in CRM (or log a Stock Build / RMA) to auto-log JSON.</td></tr>';
    } else {
      recordsBody.innerHTML = filteredRecords.map((r) => {
        const dt = r.updatedAt ? new Date(r.updatedAt).toLocaleString() : '—';
        const modeCls = r.mode === 'rma' ? 'mode-rma' : r.mode === 'stock' ? 'mode-stock' : r.mode === 'build' ? 'mode-build' : 'mode-customer';
        const modeLabel = r.mode === 'rma' ? 'RMA' : r.mode === 'stock' ? 'From Stock' : r.mode === 'build' ? 'Build' : 'Customer';
        const titleCell = r.mode === 'stock' ? (r.device || r.buildType || 'Stock Build') : (r.customer || 'Walk-in');
        const branchCell = r.transferActive && r.toBranch ? (r.branch + ' → ' + r.toBranch + ' (ATT)') : r.branch;
        const loggedDiff = r.loggedBy && r.loggedBy.toLowerCase() !== String(r.techAssigned || '').toLowerCase();
        const techCell = '<div>' + esc(r.techAssigned) + '</div>' + (loggedDiff ? '<div style="font-size:11px;color:#64748b;">by ' + esc(r.loggedBy) + '</div>' : '');
        const chkText = checkShort('D', r.diagPaidCheck) + ' · ' + checkShort('I', r.itemCheckedCheck) + ' · ' + checkShort('S', r.transferServiceCheck);
        const rmaSub = r.rmaNumber ? '<div class="mono" style="font-size:11px;color:#6d28d9;">' + esc(r.rmaNumber) + ' (' + esc(r.rmaStatus || 'Pending') + ')</div>' : '';
        return '<tr>' +
          '<td class="mono" style="white-space:nowrap;">' + esc(dt) + '</td>' +
          '<td class="mono" style="font-weight:700;">' + esc(r.ticketId) + rmaSub + '</td>' +
          '<td><span class="mode-tag ' + modeCls + '">' + modeLabel + '</span></td>' +
          '<td><strong>' + esc(titleCell) + '</strong>' + (r.phone ? '<div style="font-size:11px;color:#64748b;">' + esc(r.phone) + '</div>' : '') + '</td>' +
          '<td>' + esc(branchCell) + '</td>' +
          '<td class="mono" style="font-size:11px;white-space:nowrap;color:#475569;">' + esc(chkText) + '</td>' +
          '<td>' + techCell + '</td>' +
          '<td><div>' + esc(r.device || '—') + '</div><div class="mono" style="font-size:11px;color:#64748b;">' + esc(r.category) + (r.serial && r.serial !== 'N/A' ? ' · ' + esc(r.serial) : '') + '</div></td>' +
          '<td class="mono">' + esc(r.partsCount || 0) + '</td>' +
          '<td class="mono" style="text-align:right;font-weight:700;">' + esc(money(r.ticketTotal)) + '</td>' +
          '<td class="mono">' + esc(r.action) + '</td>' +
          '<td class="row-actions">' +
            (r.mode === 'rma' || r.rmaNumber ? '<button type="button" class="row-btn" data-rec-rma="' + esc(r.id) + '">RMA</button>' : '') +
            '<button type="button" class="row-btn" data-rec-json="' + esc(r.id) + '">JSON</button>' +
            '<button type="button" class="row-btn del" data-rec-del="' + esc(r.id) + '">Del</button>' +
          '</td>' +
        '</tr>';
      }).join('');

      recordsBody.querySelectorAll('[data-rec-rma]').forEach((btn) => {
        btn.onclick = () => {
          const rec = filteredRecords.find((x) => x.id === btn.getAttribute('data-rec-rma'));
          if (rec) openRmaModal(rec);
        };
      });

      recordsBody.querySelectorAll('[data-rec-json]').forEach((btn) => {
        btn.onclick = () => {
          const rec = filteredRecords.find((x) => x.id === btn.getAttribute('data-rec-json'));
          if (!rec) return;
          jsonModalTitle.textContent = (rec.ticketId || rec.id) + ' · Raw JSON Record';
          jsonModalPre.textContent = JSON.stringify(rec, null, 2);
          jsonModal.classList.add('open');
        };
      });

      recordsBody.querySelectorAll('[data-rec-del]').forEach((btn) => {
        btn.onclick = async () => {
          const id = btn.getAttribute('data-rec-del');
          if (!id) return;
          await fetch('/api/records?id=' + encodeURIComponent(id), { method: 'DELETE' });
          loadRecords();
        };
      });
    }

    renderRmaSection(filteredRecords, currentSummary);
    renderCharts(currentSummary);
  }

  async function loadRecords() {
    const qs = buildFilterQuery();
    try {
      const res = await fetch('/api/records' + (qs ? '?' + qs : ''), { cache: 'no-store' });
      const data = await res.json();
      if (data && data.ok) {
        allRecords = data.records || [];
        renderDashboard(data);
      }
    } catch {}
  }

  function captureChartPng(canvasId, title) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || !canvas.width || !canvas.height) return null;
    try {
      const off = document.createElement('canvas');
      off.width = canvas.width;
      off.height = canvas.height;
      const ctx = off.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, off.width, off.height);
      ctx.drawImage(canvas, 0, 0);
      return { title, dataUrl: off.toDataURL('image/png') };
    } catch {
      return null;
    }
  }

  if (exportXlsxBtn) {
    exportXlsxBtn.onclick = async () => {
      const prevLabel = exportXlsxBtn.textContent;
      exportXlsxBtn.disabled = true;
      exportXlsxBtn.textContent = 'Building XLSX...';
      try {
        const chartDefs = [
          ['chartDaily', 'Daily Activity & Revenue Trend'],
          ['chartMode', 'Ticket Mode Mix'],
          ['chartBranch', 'Revenue & Volume by Branch'],
          ['chartTech', 'Technician Activity & Totals'],
          ['chartCategory', 'Device Category Breakdown'],
          ['chartRmaStatus', 'RMA Status Breakdown'],
        ];
        const chartImages = chartDefs.map(([id, title]) => captureChartPng(id, title)).filter(Boolean);
        const res = await fetch('/api/export.xlsx', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filters: buildFilterQueryObj(),
            chartImages,
          }),
        });
        if (!res.ok) throw new Error('XLSX export failed');
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'wizz-report-charts-' + new Date().toISOString().slice(0, 10) + '.xlsx';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      } catch {
        const qs = buildFilterQuery();
        window.location.href = '/api/export.xlsx' + (qs ? '?' + qs : '');
      } finally {
        exportXlsxBtn.disabled = false;
        exportXlsxBtn.textContent = prevLabel;
      }
    };
  }

  [fMode, fBranch, fTech, fScope, fFrom, fTo].forEach((el) => { if (el) el.addEventListener('change', loadRecords); });
  if (fRmaStatus) {
    fRmaStatus.addEventListener('change', () => {
      if (currentSummary) renderRmaSection(filteredRecords, currentSummary);
    });
  }

  let myNameTimer = null;
  if (fMyName) {
    fMyName.addEventListener('input', () => {
      clearTimeout(myNameTimer);
      myNameTimer = setTimeout(async () => {
        await fetch('/api/profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ myName: fMyName.value.trim() }),
        }).catch(() => {});
        loadRecords();
      }, 300);
    });
  }
  let searchTimer = null;
  fSearch.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadRecords, 180);
  });
  clearFiltersBtn.onclick = () => {
    fMode.value = 'all';
    fBranch.value = 'all';
    fTech.value = 'all';
    if (fScope) fScope.value = 'all';
    if (fRmaStatus) fRmaStatus.value = 'all';
    fFrom.value = '';
    fTo.value = '';
    fSearch.value = '';
    loadRecords();
  };
  refreshBtn.onclick = loadRecords;

  if (openRmaPopupBtn) openRmaPopupBtn.onclick = () => openRmaModal(null);
  if (rmaSectionNewBtn) rmaSectionNewBtn.onclick = () => openRmaModal(null);
  if (closeRmaModalBtn) closeRmaModalBtn.onclick = () => rmaModal.classList.remove('open');
  if (cancelRmaModalBtn) cancelRmaModalBtn.onclick = () => rmaModal.classList.remove('open');
  if (rmaModal) rmaModal.onclick = (e) => { if (e.target === rmaModal) rmaModal.classList.remove('open'); };

  if (rmaPopupForm) {
    rmaPopupForm.onsubmit = async (e) => {
      e.preventDefault();
      const editId = document.getElementById('rmaEditId').value.trim();
      const rmaNum = document.getElementById('rmaNumberInput').value.trim();
      const tId = document.getElementById('rmaTicketId').value.trim() || rmaNum || ('RMA-' + Date.now().toString(36).toUpperCase());
      const creditNum = Number.parseFloat(document.getElementById('rmaCreditInput').value || '0') || 0;
      const payload = {
        id: editId || undefined,
        mode: 'rma',
        ticketCategory: 'rma',
        ticketId: tId,
        rmaNumber: rmaNum,
        rmaStatus: document.getElementById('rmaStatusInput').value,
        rmaType: document.getElementById('rmaTypeInput').value,
        vendor: document.getElementById('rmaVendorInput').value.trim(),
        customer: document.getElementById('rmaCustomerInput').value.trim() || 'Store / RMA',
        phone: document.getElementById('rmaPhoneInput').value.trim(),
        device: document.getElementById('rmaDeviceInput').value.trim(),
        serial: document.getElementById('rmaSerialInput').value.trim() || 'N/A',
        replacementSerial: document.getElementById('rmaReplacementSerialInput').value.trim(),
        invoice: document.getElementById('rmaInvoiceInput').value.trim(),
        purchaseDate: document.getElementById('rmaPurchaseDateInput').value,
        trackingNumber: document.getElementById('rmaTrackingInput').value.trim(),
        creditAmount: creditNum,
        price: creditNum,
        priceCustom: creditNum > 0,
        branch: document.getElementById('rmaBranchInput').value.trim() || 'Unspecified',
        techAssigned: document.getElementById('rmaTechInput').value.trim() || (fMyName.value.trim() || 'Unassigned'),
        loggedBy: fMyName.value.trim() || undefined,
        category: 'RMA / Warranty',
        description: document.getElementById('rmaNotesInput').value.trim(),
        action: 'rma-log',
      };
      await fetch('/api/records', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ record: payload }),
      });
      rmaModal.classList.remove('open');
      loadRecords();
    };
  }

  let clearArmedUntil = 0;
  clearAllBtn.onclick = async () => {
    const now = Date.now();
    if (now > clearArmedUntil) {
      clearArmedUntil = now + 3500;
      clearAllBtn.textContent = 'Confirm Clear All?';
      setTimeout(() => {
        if (Date.now() > clearArmedUntil) clearAllBtn.textContent = 'Clear All Records';
      }, 3600);
      return;
    }
    clearArmedUntil = 0;
    clearAllBtn.textContent = 'Clear All Records';
    await fetch('/api/records?all=true', { method: 'DELETE' });
    loadRecords();
  };

  importJsonInput.onchange = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const collected = [];
    for (const f of files) {
      try {
        const text = await f.text();
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) collected.push(...parsed);
        else if (parsed && Array.isArray(parsed.records)) collected.push(...parsed.records);
        else if (parsed && Array.isArray(parsed.items)) collected.push(...parsed.items.map((it) => Object.assign({ mode: 'stock' }, it)));
        else if (parsed && typeof parsed === 'object') collected.push(parsed);
      } catch {}
    }
    importJsonInput.value = '';
    if (collected.length) {
      await fetch('/api/records', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: collected.map((x) => Object.assign({ action: x.action || 'import' }, x)) }),
      });
      loadRecords();
    }
  };

  closeJsonModalBtn.onclick = () => jsonModal.classList.remove('open');
  jsonModal.onclick = (e) => { if (e.target === jsonModal) jsonModal.classList.remove('open'); };
  copyRecordJsonBtn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(jsonModalPre.textContent || '');
      copyRecordJsonBtn.textContent = 'Copied!';
      setTimeout(() => { copyRecordJsonBtn.textContent = 'Copy JSON'; }, 1400);
    } catch {}
  };

  function connectWs() {
    try {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(proto + '//' + location.host + '/ws?role=desktop&cid=report-page&app=%2Freport&page=%2Freport');
      ws.onopen = () => {
        liveStateEl.textContent = 'Live WS :' + ${port};
        liveStateEl.className = 'status-ok';
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg && msg.type === 'records:update') loadRecords();
        } catch {}
      };
      ws.onclose = () => {
        liveStateEl.textContent = 'Reconnecting :' + ${port} + '...';
        liveStateEl.className = '';
        setTimeout(connectWs, 2000);
      };
    } catch {}
  }

  loadRecords();
  connectWs();
})();
</script>
</body>
</html>`;
}

function isBlockedSmtpIp(ipRaw) {
  const ip = String(ipRaw || '').trim().toLowerCase().replace(/^::ffff:/, '');
  if (!ip) return true;
  if (ip === '::1' || ip === '0.0.0.0' || ip === '::') return true;
  if (ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) return true;
  const parts = ip.split('.').map(Number);
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
  }
  return false;
}

async function resolveSafeSmtpHost(rawHost, rawPort) {
  const host = String(rawHost || '').trim().toLowerCase();
  const port = Number(rawPort);
  if (!host || host.length > 253 || !/^[a-z0-9.-]+$/.test(host) || host === 'localhost' || host.endsWith('.local')) {
    throw new Error('Invalid SMTP host');
  }
  if (!ALLOWED_SMTP_PORTS.has(port)) {
    throw new Error('Unsupported SMTP port (use 465, 587, 25, or 2525)');
  }
  if (net.isIP(host)) {
    if (isBlockedSmtpIp(host)) throw new Error('Private or loopback SMTP addresses are not allowed');
    return { host, port };
  }
  const records = await dns.promises.lookup(host, { all: true });
  if (!records || records.length === 0) throw new Error('Could not resolve SMTP host');
  for (const rec of records) {
    if (isBlockedSmtpIp(rec.address)) {
      throw new Error('SMTP host resolves to a restricted private or loopback IP');
    }
  }
  return { host, port };
}

function createSmtpReader(socket) {
  let buf = '';
  let waiter = null;
  let closedErr = null;

  const tryFlush = () => {
    if (!waiter) return;
    const lines = buf.split(/\r?\n/);
    // Keep trailing incomplete fragment
    const completeCount = lines.length - 1;
    for (let i = 0; i < completeCount; i += 1) {
      const line = lines[i];
      if (/^\d{3} /.test(line)) {
        const consumed = lines.slice(0, i + 1).join('\r\n').length + 2;
        buf = buf.slice(Math.min(buf.length, consumed));
        const msg = lines.slice(0, i + 1).join('\n');
        const code = Number(line.slice(0, 3));
        const res = waiter;
        waiter = null;
        res.resolve({ code, text: msg });
        return;
      }
    }
  };

  socket.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    tryFlush();
  });
  socket.on('error', (err) => {
    closedErr = err || new Error('SMTP socket error');
    if (waiter) {
      const w = waiter;
      waiter = null;
      w.reject(closedErr);
    }
  });
  socket.on('close', () => {
    if (!closedErr) closedErr = new Error('SMTP connection closed');
    if (waiter) {
      const w = waiter;
      waiter = null;
      w.reject(closedErr);
    }
  });

  return {
    readResponse(timeoutMs = 12000) {
      if (closedErr) return Promise.reject(closedErr);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (waiter) waiter = null;
          reject(new Error('SMTP server timed out'));
        }, timeoutMs);
        waiter = {
          resolve: (val) => { clearTimeout(timer); resolve(val); },
          reject: (err) => { clearTimeout(timer); reject(err); },
        };
        tryFlush();
      });
    },
  };
}

async function sendSmtpCommand(socket, reader, cmd, expectCodes) {
  if (cmd !== null) {
    socket.write(cmd + '\r\n');
  }
  const resp = await reader.readResponse();
  if (!expectCodes.includes(resp.code)) {
    throw new Error(`SMTP error ${resp.code}: ${resp.text.split('\n').pop()}`);
  }
  return resp;
}

async function sendSmtpMail(opts) {
  const from = String(opts.from || '').trim();
  const to = String(opts.to || '').trim();
  const user = String(opts.user || from).trim();
  const pass = String(opts.pass || '');
  const subject = String(opts.subject || 'Service Form Copy').replace(/[\r\n]+/g, ' ').trim();
  const textBody = String(opts.body || '').replace(/\r?\n/g, '\r\n');
  const filename = String(opts.attachmentFilename || 'service-form.png').replace(/[^\w.-]/g, '') || 'service-form.png';
  const rawB64 = String(opts.attachmentBase64 || '').replace(/^data:image\/\w+;base64,/, '').replace(/\s+/g, '');

  if (!STRICT_EMAIL_RE.test(from)) throw new Error('Invalid work sender email address');
  if (!STRICT_EMAIL_RE.test(to)) throw new Error('Invalid customer recipient email address');
  if (!user || !pass) throw new Error('WizzMail username and password are required');

  const { host, port } = await resolveSafeSmtpHost(opts.host, opts.port);

  let socket = port === 465
    ? tls.connect({ host, port, servername: host, timeout: 12000 })
    : net.connect({ host, port, timeout: 12000 });

  await new Promise((resolve, reject) => {
    const eventName = port === 465 ? 'secureConnect' : 'connect';
    socket.once(eventName, resolve);
    socket.once('error', reject);
  });

  let reader = createSmtpReader(socket);
  try {
    await sendSmtpCommand(socket, reader, null, [220]);
    let ehlo = await sendSmtpCommand(socket, reader, 'EHLO wizz-helper.local', [250]);

    if (port !== 465 && /STARTTLS/i.test(ehlo.text)) {
      await sendSmtpCommand(socket, reader, 'STARTTLS', [220]);
      socket.removeAllListeners('data');
      socket.removeAllListeners('error');
      socket.removeAllListeners('close');
      socket = tls.connect({ socket, servername: host, timeout: 12000 });
      await new Promise((resolve, reject) => {
        socket.once('secureConnect', resolve);
        socket.once('error', reject);
      });
      reader = createSmtpReader(socket);
      ehlo = await sendSmtpCommand(socket, reader, 'EHLO wizz-helper.local', [250]);
    }

    if (/AUTH[^\n]*\bLOGIN\b/i.test(ehlo.text) || !/AUTH[^\n]*\bPLAIN\b/i.test(ehlo.text)) {
      await sendSmtpCommand(socket, reader, 'AUTH LOGIN', [334]);
      await sendSmtpCommand(socket, reader, Buffer.from(user, 'utf8').toString('base64'), [334]);
      await sendSmtpCommand(socket, reader, Buffer.from(pass, 'utf8').toString('base64'), [235]);
    } else {
      const plain = Buffer.from(`\u0000${user}\u0000${pass}`, 'utf8').toString('base64');
      await sendSmtpCommand(socket, reader, `AUTH PLAIN ${plain}`, [235]);
    }

    await sendSmtpCommand(socket, reader, `MAIL FROM:<${from}>`, [250]);
    await sendSmtpCommand(socket, reader, `RCPT TO:<${to}>`, [250, 251]);
    await sendSmtpCommand(socket, reader, 'DATA', [354]);

    const boundary = `----=_WizzMail_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const fromDomain = (from.split('@')[1] || 'wizztt.com').replace(/[^A-Za-z0-9.-]/g, '') || 'wizztt.com';
    const msgLines = [
      `From: <${from}>`,
      `To: <${to}>`,
      `Subject: ${subject}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${crypto.randomUUID()}@${fromDomain}>`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="utf-8"',
      'Content-Transfer-Encoding: 8bit',
      '',
      textBody,
      '',
    ];
    if (rawB64) {
      const wrappedB64 = (rawB64.match(/.{1,76}/g) || [rawB64]).join('\r\n');
      msgLines.push(
        `--${boundary}`,
        `Content-Type: image/png; name="${filename}"`,
        `Content-Disposition: attachment; filename="${filename}"`,
        'Content-Transfer-Encoding: base64',
        '',
        wrappedB64
      );
    }
    msgLines.push(`--${boundary}--`, '');

    const rawMime = msgLines.join('\r\n').replace(/(^|\r\n)\./g, '$1..');
    socket.write(rawMime + '\r\n.\r\n');
    await sendSmtpCommand(socket, reader, null, [250]);
    try { await sendSmtpCommand(socket, reader, 'QUIT', [221, 250]); } catch {}
  } finally {
    try { socket.destroy(); } catch {}
  }
}

function getMobileSignPageHtml(port) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
<title>The Wizz Computers · Phone Signer (:${port})</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800;900&display=swap" />
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body { overscroll-behavior: none; }
  body { margin: 0; font-family: 'Montserrat', system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0f1116; color: #f4f4f5; min-height: 100dvh; display: flex; flex-direction: column; }
  header { padding: 10px 14px; background: #161922; border-bottom: 1px solid #262a36; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .brand { font-weight: 700; font-size: 14px; letter-spacing: -0.01em; color: #f4f4f5; }
  .status { font-size: 11.5px; color: #facc15; font-family: ui-monospace, SFMono-Regular, monospace; white-space: nowrap; }
  .status.ok { color: #34d399; }
  .status.err { color: #f87171; }
  main { flex: 1; padding: 12px 14px calc(16px + env(safe-area-inset-bottom, 0px)); display: flex; flex-direction: column; justify-content: center; gap: 10px; max-width: 540px; width: 100%; margin: 0 auto; }
  .card { background: #161922; border: 1px solid #262a36; border-radius: 12px; padding: 10px 12px; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .ticket-copy { min-width: 0; }
  .ticket-id { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 13px; font-weight: 800; letter-spacing: 0.03em; color: #facc15; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ticket-main { font-size: 14px; font-weight: 600; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ticket-sub { font-size: 12px; color: #a1a1aa; margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .slots { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .slot-btn { min-height: 40px; padding: 7px 10px; border-radius: 10px; border: 1px solid #2f3545; background: #181c26; color: #cbd5e1; font-size: 12.5px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease; }
  .slot-btn.active { background: #facc15; color: #111318; border-color: #eab308; box-shadow: 0 4px 14px rgba(250, 204, 21, 0.18); }
  .slot-btn.signed:not(.active) { border-color: rgba(52, 211, 153, 0.5); color: #a7f3d0; }
  .slot-btn.draft:not(.active) { border-color: rgba(250, 204, 21, 0.6); color: #fef08a; }
  .name-input { min-height: 44px; width: 100%; border-radius: 10px; border: 1px solid #2f3545; background: #161922; color: #f4f4f5; padding: 0 13px; font-family: 'Montserrat', system-ui, sans-serif; font-size: 16px; font-weight: 700; outline: none; transition: border-color 120ms ease; }
  .name-input:focus { border-color: rgba(250, 204, 21, 0.65); }
  .pad-shell { background: #161922; border: 1.5px solid #2f3545; border-radius: 14px; padding: 8px; display: flex; flex-direction: column; gap: 8px; box-shadow: 0 10px 26px rgba(0, 0, 0, 0.32); transition: border-color 140ms ease, box-shadow 140ms ease; }
  .pad-shell.signing { border-color: rgba(250, 204, 21, 0.85); box-shadow: 0 0 0 2px rgba(250, 204, 21, 0.14), 0 10px 26px rgba(0, 0, 0, 0.36); }
  .pad-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 2px; }
  .pad-title { font-size: 12px; font-weight: 600; color: #e2e8f0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pad-guard { font-size: 10.5px; font-weight: 600; color: #94a3b8; background: #1e2330; border: 1px solid #2f3545; border-radius: 999px; padding: 3px 8px; white-space: nowrap; transition: color 140ms ease, border-color 140ms ease, background-color 140ms ease; }
  .pad-guard.blocked { color: #fde68a; background: rgba(250, 204, 21, 0.12); border-color: rgba(250, 204, 21, 0.45); }
  .pad-wrap { height: clamp(160px, 27dvh, 210px); background: #fcfcfd; border-radius: 10px; border: 1px solid #cbd5e1; box-shadow: inset 0 1px 4px rgba(15, 23, 42, 0.08); position: relative; overflow: hidden; touch-action: none; -webkit-user-select: none; user-select: none; }
  canvas { width: 100%; height: 100%; display: block; touch-action: none; -webkit-user-select: none; user-select: none; cursor: crosshair; }
  .baseline { position: absolute; left: 18px; right: 18px; bottom: 24%; border-bottom: 1.5px dashed #cbd5e1; pointer-events: none; }
  .sign-x { position: absolute; left: 18px; bottom: calc(24% + 4px); font-size: 14px; font-weight: 700; color: #94a3b8; pointer-events: none; line-height: 1; }
  .hint { position: absolute; left: 18px; right: 18px; bottom: 8px; font-size: 10.5px; font-weight: 600; color: #64748b; pointer-events: none; text-transform: uppercase; letter-spacing: 0.06em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .actions { display: grid; grid-template-columns: 1fr 1fr 2fr; gap: 8px; }
  .btn { min-height: 44px; border-radius: 11px; border: 1px solid #2f3545; background: #181c26; color: #f4f4f5; font-size: 13.5px; font-weight: 600; cursor: pointer; transition: background-color 120ms ease, opacity 120ms ease; }
  .btn:active:not(:disabled) { transform: scale(0.985); }
  .btn.primary { background: #facc15; color: #111318; border-color: #eab308; font-weight: 700; }
  .btn:disabled { opacity: 0.42; cursor: not-allowed; }
  .limit-banner { display: none; background: rgba(248, 113, 113, 0.14); border: 1px solid rgba(248, 113, 113, 0.55); border-radius: 10px; padding: 10px 12px; color: #fecaca; font-size: 12.5px; gap: 10px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
  .limit-banner.open { display: flex; }
  .retry-alert { display: none; background: rgba(250, 204, 21, 0.14); border: 1px solid rgba(250, 204, 21, 0.55); border-radius: 10px; padding: 9px 12px; color: #fef08a; font-size: 12.5px; font-weight: 500; }
  .retry-alert.open { display: block; }
  .retry-btn { min-height: 34px; padding: 5px 11px; border-radius: 8px; border: 1px solid rgba(248, 113, 113, 0.6); background: #2b181b; color: #fecaca; font-size: 12px; font-weight: 600; cursor: pointer; }
  .disclaimer-bar { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 12px; border-radius: 10px; border: 1px solid rgba(250, 204, 21, 0.5); background: rgba(250, 204, 21, 0.1); color: #fef08a; font-family: inherit; font-size: 12px; font-weight: 600; text-align: left; cursor: pointer; transition: background-color 120ms ease, border-color 120ms ease; }
  .disclaimer-bar:active { transform: scale(0.99); }
  .disclaimer-bar.accepted { border-color: rgba(52, 211, 153, 0.48); background: rgba(16, 185, 129, 0.1); color: #a7f3d0; }
  .disclaimer-bar-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .disclaimer-bar-action { flex-shrink: 0; font-size: 11px; font-weight: 700; text-decoration: underline; text-underline-offset: 2px; }
  .pad-lock { position: absolute; inset: 0; z-index: 4; background: rgba(15, 17, 22, 0.9); backdrop-filter: blur(2px); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 14px; text-align: center; }
  .pad-lock-text { font-size: 12.5px; font-weight: 600; color: #fef08a; max-width: 310px; line-height: 1.4; }
  .pad-lock-btn { min-height: 40px; padding: 8px 16px; font-size: 12.5px; }
  .disc-modal { position: fixed; inset: 0; z-index: 60; background: rgba(7, 9, 13, 0.84); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; padding: max(12px, env(safe-area-inset-top, 0px)) 12px max(12px, env(safe-area-inset-bottom, 0px)); }
  .disc-sheet { width: 100%; max-width: 520px; max-height: min(88dvh, 720px); background: #161922; border: 1px solid #32384a; border-radius: 16px; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65); }
  .disc-head { flex-shrink: 0; border-bottom: 1px solid #262a36; padding: 14px 16px; background: #12151d; }
  .disc-kicker { font-size: 10.5px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #facc15; }
  .disc-title { margin: 3px 0 0; font-size: 16px; font-weight: 800; color: #f4f4f5; line-height: 1.25; }
  .disc-meta { margin-top: 3px; font-size: 11.5px; color: #a1a1aa; font-family: ui-monospace, SFMono-Regular, monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .disc-body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; padding: 12px 16px; display: flex; flex-direction: column; gap: 10px; }
  .disc-item { background: #0f1219; border: 1px solid #262c3b; border-radius: 11px; padding: 11px 13px; }
  .disc-item-title { margin: 0; font-size: 13.5px; font-weight: 700; color: #facc15; line-height: 1.35; }
  .disc-item-desc { margin: 4px 0 0; font-size: 12px; color: #a1a1aa; line-height: 1.4; }
  .disc-item-list { margin: 7px 0 0; padding-left: 17px; display: flex; flex-direction: column; gap: 5px; font-size: 12.5px; color: #e4e4e7; line-height: 1.45; }
  .disc-error { flex-shrink: 0; margin: 0 16px 8px; padding: 8px 10px; border-radius: 8px; border: 1px solid rgba(248, 113, 113, 0.55); background: rgba(248, 113, 113, 0.14); color: #fecaca; font-size: 12px; font-weight: 600; line-height: 1.35; }
  .disc-foot { flex-shrink: 0; border-top: 1px solid #262a36; background: #12151d; padding: 12px 16px; display: flex; flex-direction: column; gap: 10px; }
  .disc-check-row { display: flex; align-items: flex-start; gap: 10px; font-size: 12.5px; font-weight: 600; color: #f4f4f5; line-height: 1.4; cursor: pointer; padding: 9px 11px; border-radius: 10px; border: 1px solid #2f3545; background: #181c26; }
  .disc-check-row input { width: 18px; height: 18px; margin: 1px 0 0; accent-color: #facc15; flex-shrink: 0; cursor: pointer; }
  .disc-accepted-note { font-size: 12px; font-weight: 600; color: #6ee7b7; background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(52, 211, 153, 0.4); border-radius: 9px; padding: 8px 11px; line-height: 1.35; }
  .disc-actions { display: grid; grid-template-columns: 1fr 1.6fr; gap: 8px; }
  .disc-actions.single { grid-template-columns: 1fr; }
  .disclaimer-bar[hidden], .pad-lock[hidden], .disc-modal[hidden], .disc-error[hidden], .disc-accepted-note[hidden], .disc-check-row[hidden] { display: none; }
  @media (max-height: 560px) {
    header { padding: 7px 12px; }
    main { padding: 8px 12px 12px; gap: 7px; justify-content: flex-start; }
    .card { padding: 7px 10px; }
    .slot-btn { min-height: 34px; padding: 5px 8px; font-size: 12px; }
    .name-input { min-height: 38px; font-size: 14.5px; font-weight: 700; }
    .pad-shell { padding: 6px; gap: 6px; }
    .pad-wrap { height: clamp(132px, 34dvh, 170px); }
    .btn { min-height: 38px; font-size: 12.5px; }
    .disclaimer-bar { padding: 6px 10px; font-size: 11.5px; }
    .pad-lock { gap: 7px; padding: 10px; }
    .pad-lock-text { font-size: 11.5px; }
    .disc-sheet { max-height: 94dvh; }
    .disc-head, .disc-foot { padding: 9px 12px; }
    .disc-body { padding: 9px 12px; gap: 8px; }
    .disc-title { font-size: 14.5px; }
    .disc-check-row { padding: 7px 9px; font-size: 11.5px; }
  }
</style>
</head>
<body>
  <header>
    <div class="brand">The Wizz Computers · Phone Signer</div>
    <div id="status" class="status">Connecting :${port}...</div>
  </header>
  <main>
    <div id="limitBanner" class="limit-banner">
      <span id="limitText">Connection limit reached (max 2 devices). Disconnect another device and retry.</span>
      <button type="button" class="retry-btn" id="retryConnBtn">Retry Connection</button>
    </div>
    <div id="retryAlert" class="retry-alert"></div>
    <div class="card">
      <div class="ticket-copy">
        <div id="ticketId" class="ticket-id">Waiting for ticket...</div>
        <div id="ticketMain" class="ticket-main">Ready to capture signature</div>
        <div id="ticketSub" class="ticket-sub">Bridge port ${port}</div>
      </div>
    </div>
    <div class="slots" id="slots"></div>
    <input id="signerName" class="name-input" type="text" placeholder="Optional signer name..." />
    <button type="button" id="disclaimerBar" class="disclaimer-bar" hidden>
      <span class="disclaimer-bar-text" id="disclaimerBarText"></span>
      <span class="disclaimer-bar-action" id="disclaimerBarAction">Review &amp; Accept</span>
    </button>
    <div class="pad-shell" id="padShell">
      <div class="pad-head">
        <span class="pad-title" id="padTitle">Customer Signature</span>
        <span class="pad-guard" id="padGuard">Single-input · Palm lock</span>
      </div>
      <div class="pad-wrap" id="padWrap">
        <canvas id="pad"></canvas>
        <div class="baseline"></div>
        <div class="sign-x">×</div>
        <div class="hint" id="hint">Sign above the line · Customer</div>
        <div id="padLockOverlay" class="pad-lock" hidden>
          <div class="pad-lock-text" id="padLockText">Customer must accept the selected disclaimer before signing.</div>
          <button type="button" class="btn primary pad-lock-btn" id="padLockBtn">Review &amp; Accept Disclaimer</button>
        </div>
      </div>
    </div>
    <div class="actions">
      <button type="button" class="btn" id="undoBtn">Undo</button>
      <button type="button" class="btn" id="clearBtn">Clear</button>
      <button type="button" class="btn primary" id="sendBtn" disabled>Send Signatures</button>
    </div>
  </main>
  <div id="disclaimerModal" class="disc-modal" role="dialog" aria-modal="true" aria-labelledby="discModalTitle" hidden>
    <div class="disc-sheet">
      <div class="disc-head">
        <div class="disc-kicker" id="discModalKicker">Please Review Before Signing</div>
        <h2 class="disc-title" id="discModalTitle">Repair Service Disclaimer</h2>
        <div class="disc-meta" id="discModalMeta"></div>
      </div>
      <div class="disc-body" id="discModalBody"></div>
      <div class="disc-error" id="discModalError" hidden></div>
      <div class="disc-foot">
        <label class="disc-check-row" id="discCheckRow">
          <input type="checkbox" id="discAgreeCheck" />
          <span id="discAgreeLabel">I have read and accept the disclaimer above.</span>
        </label>
        <div class="disc-accepted-note" id="discAcceptedNote" hidden></div>
        <div class="disc-actions" id="discActions">
          <button type="button" class="btn" id="discDeclineBtn">Not Now</button>
          <button type="button" class="btn primary" id="discAcceptBtn" disabled>Accept &amp; Sign</button>
        </div>
      </div>
    </div>
  </div>
<script>
(() => {
  const SLOTS = [
    { key: 'customer', label: 'Customer' },
    { key: 'personnel', label: 'Wizz Personnel' }
  ];
  const cid = (() => {
    try {
      const k = 'wizz.phone.cid.v1';
      const existing = sessionStorage.getItem(k);
      if (existing) return existing;
      const next = 'p-' + Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem(k, next);
      return next;
    } catch {
      return 'p-' + Math.random().toString(36).slice(2, 10);
    }
  })();
  const endpointLabel = location.port ? ':' + location.port : (location.hostname || ':${port}');
  let activeSlot = 'customer';
  let signedMap = {};
  let lastSeenRetryKey = '';
  const draftsBySlot = { customer: [], personnel: [] };
  const signerNamesBySlot = { customer: '', personnel: '' };

  let currentStroke = null;
  let activePointerId = null;
  let activePointerType = '';
  let activeStartedAt = 0;
  let lastPenUpAt = 0;
  const validTouchPointers = new Set();
  const ignoredPointers = new Set();

  let padCssWidth = 0;
  let padCssHeight = 0;
  let padDpr = Math.min(window.devicePixelRatio || 1, 3);
  let cachedRect = null;
  let guardFlashTimer = null;

  let ws = null;
  let wsOpen = false;
  let httpOk = false;
  let sending = false;
  let limitReached = false;
  let limitMessage = '';
  let helloTimer = null;
  let currentTicketObj = null;
  let ticketDisclaimers = [];
  let ticketDisclaimerHash = '';
  let disclaimerAcceptance = null;
  let lastAutoPromptKey = '';
  let renderedModalHash = '';
  let acceptingDisclaimer = false;
  let acceptWsTimer = null;

  const statusEl = document.getElementById('status');
  const limitBanner = document.getElementById('limitBanner');
  const limitText = document.getElementById('limitText');
  const retryConnBtn = document.getElementById('retryConnBtn');
  const retryAlert = document.getElementById('retryAlert');
  const slotsEl = document.getElementById('slots');
  const padShell = document.getElementById('padShell');
  const padWrap = document.getElementById('padWrap');
  const padTitle = document.getElementById('padTitle');
  const padGuard = document.getElementById('padGuard');
  const hintEl = document.getElementById('hint');
  const sendBtn = document.getElementById('sendBtn');
  const nameInput = document.getElementById('signerName');
  const disclaimerBar = document.getElementById('disclaimerBar');
  const disclaimerBarText = document.getElementById('disclaimerBarText');
  const disclaimerBarAction = document.getElementById('disclaimerBarAction');
  const padLockOverlay = document.getElementById('padLockOverlay');
  const padLockText = document.getElementById('padLockText');
  const padLockBtn = document.getElementById('padLockBtn');
  const discModal = document.getElementById('disclaimerModal');
  const discModalKicker = document.getElementById('discModalKicker');
  const discModalTitle = document.getElementById('discModalTitle');
  const discModalMeta = document.getElementById('discModalMeta');
  const discModalBody = document.getElementById('discModalBody');
  const discModalError = document.getElementById('discModalError');
  const discCheckRow = document.getElementById('discCheckRow');
  const discAgreeCheck = document.getElementById('discAgreeCheck');
  const discAgreeLabel = document.getElementById('discAgreeLabel');
  const discAcceptedNote = document.getElementById('discAcceptedNote');
  const discActions = document.getElementById('discActions');
  const discDeclineBtn = document.getElementById('discDeclineBtn');
  const discAcceptBtn = document.getElementById('discAcceptBtn');
  const canvas = document.getElementById('pad');
  const ctx = canvas.getContext('2d');

  function getActiveStrokes() {
    if (!Array.isArray(draftsBySlot[activeSlot])) draftsBySlot[activeSlot] = [];
    return draftsBySlot[activeSlot];
  }

  function getDraftReadySlots() {
    return SLOTS.filter((s) => Array.isArray(draftsBySlot[s.key]) && draftsBySlot[s.key].length > 0);
  }

  function flashPalmBlocked(reason) {
    if (!padGuard) return;
    padGuard.textContent = reason || 'Palm / extra touch ignored';
    padGuard.classList.add('blocked');
    if (guardFlashTimer) clearTimeout(guardFlashTimer);
    guardFlashTimer = setTimeout(() => {
      padGuard.textContent = 'Single-input · Palm lock';
      padGuard.classList.remove('blocked');
    }, 1100);
  }

  function isCustomerDisclaimerSatisfied() {
    if (!ticketDisclaimers.length || !ticketDisclaimerHash) return true;
    const tid = currentTicketObj ? String(currentTicketObj.ticketId || '') : '';
    return Boolean(
      disclaimerAcceptance &&
      disclaimerAcceptance.accepted === true &&
      disclaimerAcceptance.hash === ticketDisclaimerHash &&
      String(disclaimerAcceptance.ticketId || '') === tid
    );
  }

  function needsCustomerDisclaimer() {
    return ticketDisclaimers.length > 0 && !isCustomerDisclaimerSatisfied();
  }

  function setDiscModalError(msg) {
    const clean = String(msg || '').trim();
    if (!clean) {
      discModalError.hidden = true;
      discModalError.textContent = '';
    } else {
      discModalError.textContent = clean;
      discModalError.hidden = false;
    }
  }

  function updateDiscModalFooter() {
    const count = ticketDisclaimers.length;
    const satisfied = isCustomerDisclaimerSatisfied();
    if (satisfied) {
      discModalKicker.textContent = 'Accepted';
      discCheckRow.hidden = true;
      const when = disclaimerAcceptance && disclaimerAcceptance.acceptedAt
        ? ' at ' + new Date(disclaimerAcceptance.acceptedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
        : '';
      discAcceptedNote.textContent = '✓ Accepted ' + count + ' disclaimer' + (count === 1 ? '' : 's') + when + '.';
      discAcceptedNote.hidden = false;
      discAcceptBtn.hidden = true;
      discDeclineBtn.textContent = 'Close';
      discDeclineBtn.disabled = false;
      discActions.classList.add('single');
    } else {
      discModalKicker.textContent = 'Please Review Before Signing';
      discCheckRow.hidden = false;
      discAgreeLabel.textContent = count === 1
        ? 'I have read and accept the disclaimer above.'
        : 'I have read and accept all ' + count + ' disclaimers above.';
      discAcceptedNote.hidden = true;
      discAcceptBtn.hidden = false;
      discAcceptBtn.textContent = acceptingDisclaimer ? 'Confirming...' : 'Accept & Sign';
      discAcceptBtn.disabled = acceptingDisclaimer || !discAgreeCheck.checked || (!wsOpen && !httpOk);
      discDeclineBtn.textContent = 'Not Now';
      discDeclineBtn.disabled = acceptingDisclaimer;
      discActions.classList.remove('single');
    }
  }

  function renderDiscModalContent(resetCheck) {
    const count = ticketDisclaimers.length;
    const t = currentTicketObj || {};
    discModalTitle.textContent = count === 1
      ? (ticketDisclaimers[0].title || 'Repair Service Disclaimer')
      : 'Repair Service Disclaimers (' + count + ')';
    const metaParts = [];
    if (t.ticketId) metaParts.push('Ticket ' + t.ticketId);
    if (t.customer) metaParts.push(t.customer);
    if (t.device) metaParts.push(t.device);
    discModalMeta.textContent = metaParts.join(' · ') || 'Selected on active ticket';

    while (discModalBody.firstChild) discModalBody.removeChild(discModalBody.firstChild);
    for (let i = 0; i < ticketDisclaimers.length; i += 1) {
      const item = ticketDisclaimers[i] || {};
      const section = document.createElement('section');
      section.className = 'disc-item';

      const heading = document.createElement('h3');
      heading.className = 'disc-item-title';
      heading.textContent = item.title || ('Disclaimer ' + (i + 1));
      section.appendChild(heading);

      if (item.description) {
        const desc = document.createElement('p');
        desc.className = 'disc-item-desc';
        desc.textContent = item.description;
        section.appendChild(desc);
      }

      if (Array.isArray(item.points) && item.points.length > 0) {
        const ul = document.createElement('ul');
        ul.className = 'disc-item-list';
        for (const pt of item.points) {
          const cleanPt = String(pt || '').trim();
          if (!cleanPt) continue;
          const li = document.createElement('li');
          li.textContent = cleanPt;
          ul.appendChild(li);
        }
        if (ul.childNodes.length > 0) section.appendChild(ul);
      }
      discModalBody.appendChild(section);
    }

    if (resetCheck) {
      discAgreeCheck.checked = false;
      discModalBody.scrollTop = 0;
    }
    renderedModalHash = ticketDisclaimerHash;
    updateDiscModalFooter();
  }

  function closeDisclaimerModal() {
    discModal.hidden = true;
    setDiscModalError('');
  }

  function openDisclaimerModal(resetCheck, errorMsg) {
    if (!ticketDisclaimers.length || limitReached) return;
    const shouldReset = Boolean(resetCheck) || renderedModalHash !== ticketDisclaimerHash;
    renderDiscModalContent(shouldReset);
    setDiscModalError(errorMsg || '');
    discModal.hidden = false;
  }

  function syncDisclaimerUi(allowAutoOpen) {
    const count = ticketDisclaimers.length;
    const satisfied = isCustomerDisclaimerSatisfied();
    const required = count > 0 && !satisfied;
    const onCustomer = activeSlot === 'customer';

    if (satisfied && acceptingDisclaimer) {
      acceptingDisclaimer = false;
      if (acceptWsTimer) { clearTimeout(acceptWsTimer); acceptWsTimer = null; }
      closeDisclaimerModal();
      statusEl.textContent = 'Disclaimers accepted ✓';
      statusEl.className = 'status ok';
    }

    if (count === 0 || !onCustomer || limitReached) {
      disclaimerBar.hidden = true;
      disclaimerBar.classList.remove('accepted');
    } else {
      disclaimerBar.hidden = false;
      disclaimerBar.classList.toggle('accepted', satisfied);
      const noun = count === 1 ? 'disclaimer' : 'disclaimers';
      disclaimerBarText.textContent = satisfied
        ? '✓ ' + count + ' ' + noun + ' accepted'
        : '⚠ ' + count + ' ' + noun + ' required before signing';
      disclaimerBarAction.textContent = satisfied ? 'View' : 'Review & Accept';
    }

    if (!onCustomer || !required || limitReached) {
      padLockOverlay.hidden = true;
    } else {
      padLockText.textContent = count === 1
        ? 'Customer must accept the selected disclaimer before signing.'
        : 'Customer must accept all ' + count + ' selected disclaimers before signing.';
      padLockOverlay.hidden = false;
    }

    if (count === 0 || limitReached) {
      if (!discModal.hidden) closeDisclaimerModal();
    } else if (!discModal.hidden) {
      if (renderedModalHash !== ticketDisclaimerHash) {
        renderDiscModalContent(true);
        if (required) {
          setDiscModalError('Disclaimers were updated on the ticket — please review and accept again.');
        } else {
          setDiscModalError('');
        }
      } else {
        updateDiscModalFooter();
      }
    } else if (allowAutoOpen && onCustomer && required) {
      const tid = currentTicketObj ? String(currentTicketObj.ticketId || '') : '';
      const promptKey = tid + '|' + ticketDisclaimerHash;
      if (promptKey !== lastAutoPromptKey) {
        lastAutoPromptKey = promptKey;
        openDisclaimerModal(true);
      }
    }

    renderSlots();
    updateSendDisabled();
  }

  function setLimitError(msg) {
    limitReached = Boolean(msg);
    limitMessage = msg || '';
    if (limitReached) {
      limitBanner.classList.add('open');
      limitText.textContent = limitMessage;
      statusEl.textContent = 'Limit Reached (2 max)';
      statusEl.className = 'status err';
      wsOpen = false;
      httpOk = false;
      closeDisclaimerModal();
    } else {
      limitBanner.classList.remove('open');
    }
    syncDisclaimerUi(false);
  }

  function sendPeerHello() {
    const signerName = (nameInput.value || '').trim();
    if (wsOpen && ws && ws.readyState === 1) {
      try {
        ws.send(JSON.stringify({
          type: 'peer:hello',
          clientApp: '/sign',
          page: location.pathname || '/sign',
          activeSlot,
          signerName
        }));
        return;
      } catch {}
    }
    pollState();
  }

  function updateSendDisabled() {
    const ready = getDraftReadySlots();
    const blockedByDisc = ready.some((s) => s.key === 'customer') && needsCustomerDisclaimer();
    sendBtn.disabled = limitReached || sending || ready.length === 0 || (!wsOpen && !httpOk);
    if (blockedByDisc) {
      sendBtn.textContent = 'Accept Disclaimer to Send';
    } else if (ready.length >= 2) {
      sendBtn.textContent = 'Send Both Signatures (' + ready.length + ')';
    } else if (ready.length === 1) {
      sendBtn.textContent = 'Send ' + ready[0].label;
    } else {
      sendBtn.textContent = 'Send Signatures';
    }
    if (!discModal.hidden) updateDiscModalFooter();
  }

  function scaleStrokes(scaleX, scaleY) {
    if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY)) return;
    if (Math.abs(scaleX - 1) < 0.002 && Math.abs(scaleY - 1) < 0.002) return;
    for (const key of Object.keys(draftsBySlot)) {
      const list = draftsBySlot[key];
      if (!Array.isArray(list)) continue;
      for (const stroke of list) {
        for (const p of stroke) {
          p.x *= scaleX;
          p.y *= scaleY;
        }
      }
    }
  }

  function resizeCanvas() {
    const rect = padWrap.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    if (padCssWidth > 0 && padCssHeight > 0 && (Math.abs(w - padCssWidth) > 1 || Math.abs(h - padCssHeight) > 1)) {
      scaleStrokes(w / padCssWidth, h / padCssHeight);
    }
    padCssWidth = w;
    padCssHeight = h;
    padDpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.max(1, Math.floor(w * padDpr));
    canvas.height = Math.max(1, Math.floor(h * padDpr));
    ctx.setTransform(padDpr, 0, 0, padDpr, 0, 0);
    cachedRect = rect;
    redraw();
  }

  function drawCurveSegment(targetCtx, p0, p1, p2, p3) {
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 0.01) return;
    const w1 = typeof p1.w === 'number' ? p1.w : 2.4;
    const w2 = typeof p2.w === 'number' ? p2.w : 2.4;
    targetCtx.strokeStyle = '#0f172a';
    targetCtx.lineCap = 'round';
    targetCtx.lineJoin = 'round';
    targetCtx.lineWidth = (w1 + w2) * 0.5;
    targetCtx.beginPath();
    targetCtx.moveTo(p1.x, p1.y);
    if (segLen < 1.8) {
      targetCtx.lineTo(p2.x, p2.y);
    } else {
      const maxHandle = segLen * 0.35;
      let t1x = (p2.x - p0.x) / 6;
      let t1y = (p2.y - p0.y) / 6;
      const t1Len = Math.hypot(t1x, t1y);
      if (t1Len > maxHandle && t1Len > 0) {
        const s = maxHandle / t1Len;
        t1x *= s;
        t1y *= s;
      }
      let t2x = (p3.x - p1.x) / 6;
      let t2y = (p3.y - p1.y) / 6;
      const t2Len = Math.hypot(t2x, t2y);
      if (t2Len > maxHandle && t2Len > 0) {
        const s = maxHandle / t2Len;
        t2x *= s;
        t2y *= s;
      }
      targetCtx.bezierCurveTo(
        p1.x + t1x,
        p1.y + t1y,
        p2.x - t2x,
        p2.y - t2y,
        p2.x,
        p2.y
      );
    }
    targetCtx.stroke();
  }

  function drawStrokesOnCtx(targetCtx, slotStrokes) {
    targetCtx.lineCap = 'round';
    targetCtx.lineJoin = 'round';
    targetCtx.strokeStyle = '#0f172a';
    targetCtx.fillStyle = '#0f172a';
    for (const s of slotStrokes) {
      if (s.length === 0) continue;
      let isDot = s.length === 1;
      if (!isDot && s.length <= 3) {
        let minX = s[0].x, maxX = s[0].x, minY = s[0].y, maxY = s[0].y;
        for (const p of s) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
        if (maxX - minX < 1.1 && maxY - minY < 1.1) {
          isDot = true;
        }
      }
      if (isDot) {
        const r = typeof s[0].w === 'number' ? Math.max(1.05, s[0].w * 0.52) : 1.35;
        targetCtx.beginPath();
        targetCtx.arc(s[0].x, s[0].y, r, 0, Math.PI * 2);
        targetCtx.fill();
        continue;
      }
      for (let i = 0; i < s.length - 1; i++) {
        const p0 = s[Math.max(0, i - 1)];
        const p1 = s[i];
        const p2 = s[i + 1];
        const p3 = s[Math.min(s.length - 1, i + 2)];
        drawCurveSegment(targetCtx, p0, p1, p2, p3);
      }
    }
  }

  function redraw() {
    ctx.clearRect(0, 0, canvas.width / padDpr, canvas.height / padDpr);
    drawStrokesOnCtx(ctx, getActiveStrokes());
    renderSlots();
    updateSendDisabled();
  }

  function pointFromSample(sample, pointerType, prevPoint) {
    const r = cachedRect || canvas.getBoundingClientRect();
    let targetW = 2.45;
    if (pointerType === 'pen') {
      const rawP = typeof sample.pressure === 'number' && sample.pressure > 0
        ? Math.min(1, Math.max(0.08, sample.pressure))
        : 0.45;
      targetW = 1.7 + rawP * 1.45;
    }
    const w = prevPoint && typeof prevPoint.w === 'number'
      ? (prevPoint.w * 0.45 + targetW * 0.55)
      : targetW;
    return {
      x: Math.max(0, Math.min(r.width, sample.clientX - r.left)),
      y: Math.max(0, Math.min(r.height, sample.clientY - r.top)),
      w
    };
  }

  function isLikelyPalm(e) {
    if (e.pointerType !== 'touch') return false;
    const w = Number(e.width || 0);
    const h = Number(e.height || 0);
    if (w >= 28 || h >= 28) return true;
    if (w > 0 && h > 0 && w * h >= 620) return true;
    return false;
  }

  function abortCurrentTouchStrokeIfAccidental() {
    if (!currentStroke || activePointerType !== 'touch') return false;
    const elapsed = Date.now() - activeStartedAt;
    if (elapsed > 140) return false;
    let span = 0;
    const p0 = currentStroke[0];
    for (const p of currentStroke) {
      span = Math.max(span, Math.hypot(p.x - p0.x, p.y - p0.y));
    }
    if (span < 10) {
      const list = getActiveStrokes();
      if (list[list.length - 1] === currentStroke) list.pop();
      currentStroke = null;
      if (activePointerId !== null) {
        validTouchPointers.delete(activePointerId);
        ignoredPointers.add(activePointerId);
      }
      activePointerId = null;
      activePointerType = '';
      padShell.classList.remove('signing');
      redraw();
      return true;
    }
    return false;
  }

  function drawLiveTail(stroke) {
    const len = stroke.length;
    if (len === 1) {
      const pt = stroke[0];
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, Math.max(1.0, (pt.w || 2.4) * 0.5), 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    const p0 = stroke[Math.max(0, len - 3)];
    const p1 = stroke[len - 2];
    const p2 = stroke[len - 1];
    drawCurveSegment(ctx, p0, p1, p2, p2);
  }

  function appendPointerSamples(e) {
    if (!currentStroke || activePointerId !== e.pointerId) return;
    const pType = e.pointerType || activePointerType || 'touch';
    const minStep = pType === 'pen' ? 0.15 : 0.45;
    const samples = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
    const list = samples && samples.length > 0 ? samples : [e];
    for (const sample of list) {
      const prev = currentStroke[currentStroke.length - 1];
      const pt = pointFromSample(sample, pType, prev);
      if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= minStep) {
        currentStroke.push(pt);
        drawLiveTail(currentStroke);
      }
    }
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (activeSlot === 'customer' && needsCustomerDisclaimer() && !limitReached) {
      e.preventDefault();
      openDisclaimerModal(true);
      return;
    }
    e.preventDefault();

    if (e.pointerType === 'touch') {
      if (isLikelyPalm(e)) {
        ignoredPointers.add(e.pointerId);
        flashPalmBlocked('Palm ignored');
        return;
      }
      if (Date.now() - lastPenUpAt < 750) {
        ignoredPointers.add(e.pointerId);
        flashPalmBlocked('Stylus priority');
        return;
      }
    }

    // Stylus always overrides an accidental touch, and ignores resting palms
    if (activePointerId !== null) {
      if (e.pointerType === 'pen' && activePointerType === 'touch' && abortCurrentTouchStrokeIfAccidental()) {
        // Promoted stylus over accidental pre-touch
      } else {
        ignoredPointers.add(e.pointerId);
        flashPalmBlocked('Multi-touch locked');
        return;
      }
    }

    if (e.pointerType === 'touch') {
      validTouchPointers.add(e.pointerId);
      if (validTouchPointers.size > 1) {
        validTouchPointers.delete(e.pointerId);
        ignoredPointers.add(e.pointerId);
        flashPalmBlocked('Multi-touch locked');
        return;
      }
    }

    cachedRect = padWrap.getBoundingClientRect();
    activePointerId = e.pointerId;
    activePointerType = e.pointerType || 'touch';
    activeStartedAt = Date.now();
    try { canvas.setPointerCapture(e.pointerId); } catch {}

    const pt = pointFromSample(e, activePointerType, null);
    currentStroke = [pt];
    const strokes = getActiveStrokes();
    const wasEmpty = strokes.length === 0;
    strokes.push(currentStroke);
    drawLiveTail(currentStroke);
    padShell.classList.add('signing');
    if (wasEmpty) {
      renderSlots();
      updateSendDisabled();
    }
  });

  canvas.addEventListener('pointerrawupdate', (e) => {
    if (e.pointerType !== 'pen') return;
    if (ignoredPointers.has(e.pointerId)) return;
    if (!currentStroke || activePointerId !== e.pointerId) return;
    appendPointerSamples(e);
  });

  canvas.addEventListener('pointermove', (e) => {
    if (ignoredPointers.has(e.pointerId)) return;
    if (!currentStroke || activePointerId !== e.pointerId) return;
    e.preventDefault();
    if (e.pointerType === 'touch' && isLikelyPalm(e)) {
      abortCurrentTouchStrokeIfAccidental();
      validTouchPointers.delete(e.pointerId);
      ignoredPointers.add(e.pointerId);
      flashPalmBlocked('Palm ignored');
      return;
    }
    appendPointerSamples(e);
  });

  const endStroke = (e) => {
    validTouchPointers.delete(e.pointerId);
    if (ignoredPointers.has(e.pointerId)) {
      ignoredPointers.delete(e.pointerId);
      return;
    }
    if (activePointerId !== e.pointerId) return;
    if (activePointerType === 'pen') lastPenUpAt = Date.now();
    try {
      if (canvas.hasPointerCapture && canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
    } catch {}
    activePointerId = null;
    activePointerType = '';
    currentStroke = null;
    padShell.classList.remove('signing');
    redraw();
  };
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);
  canvas.addEventListener('lostpointercapture', endStroke);

  // Prevent browser pinch-zoom or secondary touch gestures on pad
  canvas.addEventListener('touchstart', (e) => {
    if (e.touches && e.touches.length > 1) {
      e.preventDefault();
      if (activePointerType !== 'pen') {
        flashPalmBlocked('Multi-touch locked');
      }
    }
  }, { passive: false });
  padWrap.addEventListener('gesturestart', (e) => e.preventDefault());
  padWrap.addEventListener('gesturechange', (e) => e.preventDefault());
  window.addEventListener('blur', () => {
    validTouchPointers.clear();
    ignoredPointers.clear();
    activePointerId = null;
    activePointerType = '';
    currentStroke = null;
    padShell.classList.remove('signing');
  });

  function switchSlot(nextKey) {
    if (nextKey === activeSlot) return;
    signerNamesBySlot[activeSlot] = nameInput.value || '';
    activeSlot = nextKey;
    currentStroke = null;
    activePointerId = null;
    activePointerType = '';
    validTouchPointers.clear();
    ignoredPointers.clear();
    padShell.classList.remove('signing');
    nameInput.value = signerNamesBySlot[activeSlot] || '';
    const slotMeta = SLOTS.find((s) => s.key === activeSlot);
    const label = slotMeta ? slotMeta.label : activeSlot;
    padTitle.textContent = label + ' Signature';
    hintEl.textContent = 'Sign above the line · ' + label;
    if (activeSlot !== 'customer' && !discModal.hidden && needsCustomerDisclaimer()) {
      closeDisclaimerModal();
    }
    redraw();
    syncDisclaimerUi(false);
    if (activeSlot === 'customer' && needsCustomerDisclaimer() && !limitReached) {
      const tid = currentTicketObj ? String(currentTicketObj.ticketId || '') : '';
      lastAutoPromptKey = tid + '|' + ticketDisclaimerHash;
      openDisclaimerModal(true);
    }
    sendPeerHello();
  }

  function renderSlots() {
    slotsEl.innerHTML = '';
    const custNeedsDisc = needsCustomerDisclaimer();
    for (const item of SLOTS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const hasDraft = Array.isArray(draftsBySlot[item.key]) && draftsBySlot[item.key].length > 0;
      const isSigned = Boolean(signedMap[item.key]);
      btn.className = 'slot-btn' + (activeSlot === item.key ? ' active' : '') + (isSigned ? ' signed' : '') + (hasDraft ? ' draft' : '');
      const prefix = (item.key === 'customer' && custNeedsDisc && !hasDraft && !isSigned) ? '⚠ ' : (hasDraft ? '● ' : (isSigned ? '✓ ' : ''));
      const suffix = hasDraft ? ' (Draft)' : '';
      btn.textContent = prefix + item.label + suffix;
      btn.onclick = () => switchSlot(item.key);
      slotsEl.appendChild(btn);
    }
  }

  nameInput.addEventListener('input', () => {
    signerNamesBySlot[activeSlot] = nameInput.value || '';
    if (helloTimer) clearTimeout(helloTimer);
    helloTimer = setTimeout(sendPeerHello, 250);
  });

  function applyState(state) {
    if (!state || typeof state !== 'object') return;
    let ticketSwitched = false;
    let touchedDisclaimer = false;
    if (state.ticket && typeof state.ticket === 'object') {
      const prevTicketId = currentTicketObj ? String(currentTicketObj.ticketId || '') : '';
      const t = state.ticket;
      const nextTicketId = String(t.ticketId || '');
      currentTicketObj = t;
      ticketDisclaimers = Array.isArray(t.disclaimers) ? t.disclaimers : [];
      ticketDisclaimerHash = String(t.disclaimerHash || '');
      touchedDisclaimer = true;
      document.getElementById('ticketId').textContent = (t.ticketId || 'Ticket') + (t.branch ? ' · ' + t.branch : '');
      document.getElementById('ticketMain').textContent = t.customer || 'Walk-in Customer';
      document.getElementById('ticketSub').textContent = [t.device, t.subject].filter(Boolean).join(' — ') || 'Ready for signature';
      if (prevTicketId && nextTicketId && prevTicketId !== nextTicketId) {
        draftsBySlot.customer = [];
        draftsBySlot.personnel = [];
        lastAutoPromptKey = '';
        ticketSwitched = true;
      }
    }
    if ('disclaimerAcceptance' in state) {
      const wasAccepted = Boolean(disclaimerAcceptance && disclaimerAcceptance.accepted);
      disclaimerAcceptance = state.disclaimerAcceptance && typeof state.disclaimerAcceptance === 'object'
        ? state.disclaimerAcceptance
        : null;
      if (wasAccepted && !disclaimerAcceptance) {
        lastAutoPromptKey = '';
      }
      touchedDisclaimer = true;
    }
    if ('lastRetrySlot' in state) {
      const retrySlot = state.lastRetrySlot ? String(state.lastRetrySlot) : '';
      const slotMeta = SLOTS.find((s) => s.key === retrySlot);
      if (retrySlot && slotMeta) {
        const retryKey = retrySlot + '|' + (state.lastRetryAt || '');
        if (retryKey !== lastSeenRetryKey) {
          lastSeenRetryKey = retryKey;
          switchSlot(retrySlot);
        }
        retryAlert.textContent = 'Retry requested for ' + slotMeta.label + ' — please re-sign below.';
        retryAlert.classList.add('open');
      } else {
        lastSeenRetryKey = '';
        retryAlert.classList.remove('open');
      }
    }
    if (state.signatures) {
      signedMap = state.signatures;
      renderSlots();
    }
    if (ticketSwitched) {
      redraw();
    }
    if (touchedDisclaimer) {
      syncDisclaimerUi(true);
    }
  }

  function exportSlotDataUrl(slotKey) {
    const slotStrokes = draftsBySlot[slotKey] || [];
    if (!slotStrokes.length) return '';
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of slotStrokes) {
      for (const p of s) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
    }
    if (!Number.isFinite(minX)) return '';
    const off = document.createElement('canvas');
    off.width = canvas.width;
    off.height = canvas.height;
    const offCtx = off.getContext('2d');
    if (!offCtx) return '';
    offCtx.setTransform(padDpr, 0, 0, padDpr, 0, 0);
    drawStrokesOnCtx(offCtx, slotStrokes);

    const pad = 12;
    const sx = Math.max(0, Math.floor((minX - pad) * padDpr));
    const sy = Math.max(0, Math.floor((minY - pad) * padDpr));
    const ex = Math.min(off.width, Math.ceil((maxX + pad) * padDpr));
    const ey = Math.min(off.height, Math.ceil((maxY + pad) * padDpr));
    const cw = Math.max(40, ex - sx);
    const ch = Math.max(24, ey - sy);
    const out = document.createElement('canvas');
    out.width = cw;
    out.height = ch;
    const outCtx = out.getContext('2d');
    if (!outCtx) return off.toDataURL('image/png');
    outCtx.drawImage(off, sx, sy, cw, ch, 0, 0, cw, ch);
    return out.toDataURL('image/png');
  }

  function pollState() {
    const q = new URLSearchParams({
      role: 'phone',
      cid,
      app: '/sign',
      page: location.pathname || '/sign',
      slot: activeSlot,
      name: (nameInput.value || '').trim(),
      _t: String(Date.now())
    });
    fetch('/api/signature/state?' + q.toString(), { cache: 'no-store' })
      .then(async (r) => {
        let data = null;
        try { data = await r.json(); } catch {}
        if (r.status === 429 || (data && data.code === 'DEVICE_LIMIT_REACHED')) {
          setLimitError((data && data.error) || 'Connection limit reached: maximum 2 signing devices allowed.');
          return;
        }
        if (!r.ok) throw new Error('HTTP ' + r.status);
        setLimitError('');
        httpOk = true;
        applyState(data);
        if (!wsOpen) {
          statusEl.textContent = 'Connected (HTTP) ' + endpointLabel;
          statusEl.className = 'status ok';
        }
        updateSendDisabled();
      })
      .catch(() => {
        if (limitReached) return;
        httpOk = false;
        if (!wsOpen) {
          statusEl.textContent = 'Reconnecting...';
          statusEl.className = 'status err';
        }
        updateSendDisabled();
      });
  }

  document.getElementById('undoBtn').onclick = () => { getActiveStrokes().pop(); redraw(); };
  document.getElementById('clearBtn').onclick = () => { draftsBySlot[activeSlot] = []; redraw(); };
  disclaimerBar.onclick = () => openDisclaimerModal(!isCustomerDisclaimerSatisfied());
  padLockBtn.onclick = () => openDisclaimerModal(true);
  discAgreeCheck.addEventListener('change', () => {
    setDiscModalError('');
    updateDiscModalFooter();
  });
  discDeclineBtn.onclick = () => {
    if (acceptingDisclaimer) return;
    closeDisclaimerModal();
  };
  discAcceptBtn.onclick = async () => {
    if (acceptingDisclaimer || !discAgreeCheck.checked || !ticketDisclaimerHash || limitReached) return;
    acceptingDisclaimer = true;
    setDiscModalError('');
    updateDiscModalFooter();
    signerNamesBySlot[activeSlot] = nameInput.value || '';
    const customerName = (signerNamesBySlot.customer || (activeSlot === 'customer' ? nameInput.value : '') || '').trim();
    const payload = {
      hash: ticketDisclaimerHash,
      ticketId: currentTicketObj ? String(currentTicketObj.ticketId || '') : '',
      signerName: customerName,
      cid,
      role: 'phone'
    };
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const reqTimer = controller ? setTimeout(() => controller.abort(), 5000) : null;
    try {
      const res = await fetch('/api/signature/disclaimer-accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller ? controller.signal : undefined
      });
      let data = null;
      try { data = await res.json(); } catch {}
      if (res.status === 429 || (data && data.code === 'DEVICE_LIMIT_REACHED')) {
        acceptingDisclaimer = false;
        setLimitError((data && data.error) || 'Connection limit reached: maximum 2 signing devices allowed.');
        return;
      }
      if (res.status === 409 || (data && data.code === 'DISCLAIMER_STALE')) {
        acceptingDisclaimer = false;
        if (data) applyState(data);
        setDiscModalError((data && data.error) || 'Disclaimers were updated — please review and accept again.');
        updateDiscModalFooter();
        return;
      }
      if (data && data.code === 'NO_DISCLAIMERS') {
        acceptingDisclaimer = false;
        applyState(data);
        closeDisclaimerModal();
        return;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      acceptingDisclaimer = false;
      applyState(data);
      closeDisclaimerModal();
      statusEl.textContent = 'Disclaimers accepted ✓';
      statusEl.className = 'status ok';
    } catch {
      if (wsOpen && ws && ws.readyState === 1 && !limitReached) {
        try {
          ws.send(JSON.stringify({ type: 'disclaimer:accept', hash: payload.hash, signerName: payload.signerName }));
          setTimeout(pollState, 350);
          if (acceptWsTimer) clearTimeout(acceptWsTimer);
          acceptWsTimer = setTimeout(() => {
            acceptWsTimer = null;
            if (acceptingDisclaimer) {
              acceptingDisclaimer = false;
              setDiscModalError('Could not confirm acceptance — check connection and tap Accept again.');
              updateDiscModalFooter();
            }
          }, 4000);
          return;
        } catch {}
      }
      acceptingDisclaimer = false;
      setDiscModalError('Could not reach signer bridge — please try again.');
      updateDiscModalFooter();
    } finally {
      if (reqTimer) clearTimeout(reqTimer);
    }
  };
  retryConnBtn.onclick = () => {
    setLimitError('');
    pollState();
    connectWs();
  };
  sendBtn.onclick = async () => {
    const readySlots = getDraftReadySlots();
    if (!readySlots.length || sending || limitReached) return;
    if (readySlots.some((s) => s.key === 'customer') && needsCustomerDisclaimer()) {
      openDisclaimerModal(true, 'Please accept the disclaimer(s) before sending the customer signature.');
      return;
    }
    sending = true;
    updateSendDisabled();
    signerNamesBySlot[activeSlot] = nameInput.value || '';
    const items = readySlots.map((s) => ({
      slot: s.key,
      dataUrl: exportSlotDataUrl(s.key),
      signerName: (signerNamesBySlot[s.key] || '').trim()
    })).filter((it) => it.dataUrl);
    if (!items.length) {
      sending = false;
      updateSendDisabled();
      return;
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const reqTimer = controller ? setTimeout(() => controller.abort(), 5000) : null;
    try {
      const res = await fetch('/api/signature/sign-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, cid, role: 'phone' }),
        signal: controller ? controller.signal : undefined
      });
      let data = null;
      try { data = await res.json(); } catch {}
      if (res.status === 429 || (data && data.code === 'DEVICE_LIMIT_REACHED')) {
        setLimitError((data && data.error) || 'Connection limit reached: maximum 2 signing devices allowed.');
        return;
      }
      if (res.status === 409 || (data && data.code === 'DISCLAIMER_REQUIRED')) {
        if (data) applyState(data);
        if (activeSlot !== 'customer') switchSlot('customer');
        openDisclaimerModal(true, (data && data.error) || 'Customer must accept the disclaimer(s) before signing.');
        statusEl.textContent = 'Disclaimer required';
        statusEl.className = 'status err';
        return;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      applyState(data);
      for (const it of items) draftsBySlot[it.slot] = [];
      redraw();
      statusEl.textContent = items.length > 1 ? 'Sent ' + items.map((i) => i.slot).join(' + ') + ' ✓' : 'Sent ' + items[0].slot + ' ✓';
      statusEl.className = 'status ok';
    } catch {
      if (wsOpen && ws && ws.readyState === 1 && !limitReached && !(items.some((i) => i.slot === 'customer') && needsCustomerDisclaimer())) {
        try {
          ws.send(JSON.stringify({ type: 'signature:submit-batch', items }));
          const nextSigned = Object.assign({}, signedMap);
          for (const it of items) {
            nextSigned[it.slot] = { slot: it.slot, dataUrl: it.dataUrl, signerName: it.signerName, signedAt: new Date().toISOString() };
            draftsBySlot[it.slot] = [];
          }
          signedMap = nextSigned;
          redraw();
          statusEl.textContent = items.length > 1 ? 'Sent ' + items.map((i) => i.slot).join(' + ') + ' ✓' : 'Sent ' + items[0].slot + ' ✓';
          statusEl.className = 'status ok';
          setTimeout(pollState, 350);
        } catch {
          statusEl.textContent = 'Send failed — retrying connection';
          statusEl.className = 'status err';
        }
      } else if (!limitReached) {
        statusEl.textContent = 'Send failed — retrying connection';
        statusEl.className = 'status err';
      }
    } finally {
      if (reqTimer) clearTimeout(reqTimer);
      sending = false;
      updateSendDisabled();
    }
  };

  function connectWs() {
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    try {
      const q = new URLSearchParams({
        role: 'phone',
        cid,
        app: '/sign',
        page: location.pathname || '/sign',
        slot: activeSlot,
        name: (nameInput.value || '').trim()
      });
      ws = new WebSocket(proto + '//' + location.host + '/ws?' + q.toString());
      ws.onopen = () => {
        setLimitError('');
        wsOpen = true;
        statusEl.textContent = 'Connected ' + endpointLabel;
        statusEl.className = 'status ok';
        sendPeerHello();
        updateSendDisabled();
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg && msg.type === 'error:limit') {
            setLimitError(msg.message || 'Connection limit reached: maximum 2 signing devices allowed.');
            return;
          }
          if (msg && msg.type === 'error:disclaimer') {
            acceptingDisclaimer = false;
            if (acceptWsTimer) { clearTimeout(acceptWsTimer); acceptWsTimer = null; }
            applyState(msg);
            if (msg.code === 'NO_DISCLAIMERS') {
              closeDisclaimerModal();
              return;
            }
            if (needsCustomerDisclaimer() && activeSlot !== 'customer') switchSlot('customer');
            openDisclaimerModal(true, msg.message || 'Customer must accept the disclaimer(s) before signing.');
            statusEl.textContent = 'Disclaimer required';
            statusEl.className = 'status err';
            return;
          }
          applyState(msg);
        } catch {}
      };
      ws.onclose = (ev) => {
        wsOpen = false;
        if (ev && ev.code === 4002) {
          setLimitError(limitMessage || 'Connection limit reached: maximum 2 signing devices allowed.');
          return;
        }
        if (limitReached) {
          updateSendDisabled();
          return;
        }
        if (!httpOk) {
          statusEl.textContent = 'Reconnecting...';
          statusEl.className = 'status';
        }
        updateSendDisabled();
        setTimeout(connectWs, 2000);
      };
    } catch {
      wsOpen = false;
    }
  }

  window.addEventListener('pagehide', () => {
    try {
      if (navigator.sendBeacon) {
        navigator.sendBeacon('/api/signature/disconnect', new Blob([JSON.stringify({ cid })], { type: 'application/json' }));
      }
    } catch {}
  });
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => resizeCanvas()).observe(padWrap);
  }
  window.addEventListener('resize', resizeCanvas);
  renderSlots();
  resizeCanvas();
  pollState();
  setInterval(() => {
    if (!limitReached) pollState();
  }, 2500);
  connectWs();
})();
</script>
</body>
</html>`;
}

function getLanAddresses() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(ifaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family !== 'IPv4' || info.internal) continue;
      const addr = info.address;
      if (addr.startsWith('127.') || addr.startsWith('172.') || addr.startsWith('169.254.')) continue;
      ips.push(addr);
    }
  }
  ips.sort((a, b) => {
    const score = (ip) => (ip.startsWith('10.0.') ? 0 : ip.startsWith('10.') ? 1 : ip.startsWith('192.168.') ? 2 : 3);
    return score(a) - score(b);
  });
  return ips;
}

// Pure-JS ISO-18004 Byte-mode ECC-M QR generator (zero npm dependencies, Versions 1..14)
const QR_M_SPECS = [
  null,
  { data: 16, blocks: [[1, 16, 10]] },
  { data: 28, blocks: [[1, 28, 16]] },
  { data: 44, blocks: [[1, 44, 26]] },
  { data: 64, blocks: [[2, 32, 18]] },
  { data: 86, blocks: [[2, 43, 24]] },
  { data: 108, blocks: [[4, 27, 16]] },
  { data: 124, blocks: [[4, 31, 18]] },
  { data: 154, blocks: [[2, 38, 22], [2, 39, 22]] },
  { data: 182, blocks: [[3, 36, 22], [2, 37, 22]] },
  { data: 216, blocks: [[4, 43, 26], [1, 44, 26]] },
  { data: 254, blocks: [[1, 50, 30], [4, 51, 30]] },
  { data: 290, blocks: [[6, 36, 22], [2, 37, 22]] },
  { data: 334, blocks: [[8, 37, 22], [1, 38, 22]] },
  { data: 365, blocks: [[4, 40, 24], [5, 41, 24]] },
];
const QR_ALIGN = [
  [], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
  [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66],
];
const QR_GF_EXP = new Uint8Array(512);
const QR_GF_LOG = new Uint8Array(256);
for (let i = 0, v = 1; i < 255; i += 1) {
  QR_GF_EXP[i] = v;
  QR_GF_EXP[i + 255] = v;
  QR_GF_LOG[v] = i;
  v <<= 1;
  if (v & 256) v ^= 0x11d;
}
function qrGfMul(a, b) {
  return a === 0 || b === 0 ? 0 : QR_GF_EXP[QR_GF_LOG[a] + QR_GF_LOG[b]];
}
function qrRsEncode(data, ecLen) {
  let gen = [1];
  for (let i = 0; i < ecLen; i += 1) {
    const next = new Array(gen.length + 1).fill(0);
    const r = QR_GF_EXP[i];
    for (let j = 0; j < gen.length; j += 1) {
      next[j] ^= gen[j];
      next[j + 1] ^= qrGfMul(gen[j], r);
    }
    gen = next;
  }
  const rem = new Array(ecLen).fill(0);
  for (const b of data) {
    const factor = b ^ rem.shift();
    rem.push(0);
    if (factor !== 0) {
      for (let i = 0; i < ecLen; i += 1) rem[i] ^= qrGfMul(gen[i + 1], factor);
    }
  }
  return rem;
}
function makeQrMatrix(text) {
  const bytes = Array.from(Buffer.from(String(text || ''), 'utf8'));
  let ver = 1;
  while (ver <= 14) {
    const cap = QR_M_SPECS[ver].data;
    const overheadBits = 4 + (ver <= 9 ? 8 : 16);
    if (overheadBits + bytes.length * 8 <= cap * 8) break;
    ver += 1;
  }
  if (ver > 14) throw new Error('Text too long for QR');
  const spec = QR_M_SPECS[ver];
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, ver <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);
  const capBits = spec.data * 8;
  for (let i = 0; i < 4 && bits.length < capBits; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const pads = [0xec, 0x11];
  for (let p = 0; bits.length < capBits; p += 1) pushBits(pads[p & 1], 8);
  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) b = (b << 1) | bits[i + j];
    dataBytes.push(b);
  }
  const dataBlocks = [];
  const ecBlocks = [];
  let off = 0;
  for (const [count, dLen, ecLen] of spec.blocks) {
    for (let i = 0; i < count; i += 1) {
      const blk = dataBytes.slice(off, off + dLen);
      off += dLen;
      dataBlocks.push(blk);
      ecBlocks.push(qrRsEncode(blk, ecLen));
    }
  }
  const codewords = [];
  const maxD = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxD; i += 1) for (const b of dataBlocks) if (i < b.length) codewords.push(b[i]);
  const maxE = Math.max(...ecBlocks.map((b) => b.length));
  for (let i = 0; i < maxE; i += 1) for (const b of ecBlocks) if (i < b.length) codewords.push(b[i]);

  const size = ver * 4 + 17;
  const mod = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const res = Array.from({ length: size }, () => new Uint8Array(size));
  const setFn = (r, c, v) => {
    mod[r][c] = v ? 1 : 0;
    res[r][c] = 1;
  };
  const placeFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const on =
          dr >= 0 &&
          dr <= 6 &&
          dc >= 0 &&
          dc <= 6 &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFn(r, c, on);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);
  for (let i = 8; i < size - 8; i += 1) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }
  setFn(size - 8, 8, 1);
  const ap = QR_ALIGN[ver];
  for (const ar of ap) {
    for (const ac of ap) {
      if ((ar <= 8 && ac <= 8) || (ar <= 8 && ac >= size - 8) || (ar >= size - 8 && ac <= 8)) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          setFn(ar + dr, ac + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }
  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      res[8][i] = 1;
      res[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i += 1) {
    res[8][size - 1 - i] = 1;
    if (i < 7) res[size - 1 - i][8] = 1;
  }
  if (ver >= 7) {
    let rem = ver << 12;
    for (let i = 0; i < 6; i += 1) if (rem & (1 << (17 - i))) rem ^= 0x1f25 << (5 - i);
    const vbits = (ver << 12) | rem;
    for (let i = 0; i < 18; i += 1) {
      const bit = (vbits >> i) & 1;
      setFn(Math.floor(i / 3), size - 11 + (i % 3), bit);
      setFn(size - 11 + (i % 3), Math.floor(i / 3), bit);
    }
  }
  let cwIdx = 0;
  let bitIdx = 7;
  let up = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < size; step += 1) {
      const r = up ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc += 1) {
        const c = col - dc;
        if (!res[r][c]) {
          let b = 0;
          if (cwIdx < codewords.length) {
            b = (codewords[cwIdx] >> bitIdx) & 1;
            bitIdx -= 1;
            if (bitIdx < 0) {
              bitIdx = 7;
              cwIdx += 1;
            }
          }
          mod[r][c] = b;
        }
      }
    }
    up = !up;
  }
  const maskFn = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];
  const applyFormat = (grid, mask) => {
    const fmtData = (0b00 << 3) | mask;
    let r = fmtData << 10;
    for (let i = 14; i >= 10; i -= 1) if ((r >> i) & 1) r ^= 0x537 << (i - 10);
    const fmt = ((fmtData << 10) | r) ^ 0x5412;
    for (let i = 0; i < 6; i += 1) grid[8][i] = (fmt >> (14 - i)) & 1;
    grid[8][7] = (fmt >> 8) & 1;
    grid[8][8] = (fmt >> 7) & 1;
    grid[7][8] = (fmt >> 6) & 1;
    for (let i = 0; i < 6; i += 1) grid[5 - i][8] = (fmt >> (5 - i)) & 1;
    for (let i = 0; i < 8; i += 1) grid[8][size - 1 - i] = (fmt >> i) & 1;
    for (let i = 0; i < 7; i += 1) grid[size - 1 - i][8] = (fmt >> (14 - i)) & 1;
  };
  const penalty = (g) => {
    let p = 0;
    for (let r = 0; r < size; r += 1) {
      let run = 1;
      for (let c = 1; c < size; c += 1) {
        if (g[r][c] === g[r][c - 1]) {
          run += 1;
          if (run === 5) p += 3;
          else if (run > 5) p += 1;
        } else run = 1;
      }
      run = 1;
      for (let c = 1; c < size; c += 1) {
        if (g[c][r] === g[c - 1][r]) {
          run += 1;
          if (run === 5) p += 3;
          else if (run > 5) p += 1;
        } else run = 1;
      }
    }
    for (let r = 0; r < size - 1; r += 1) {
      for (let c = 0; c < size - 1; c += 1) {
        const v = g[r][c];
        if (v === g[r][c + 1] && v === g[r + 1][c] && v === g[r + 1][c + 1]) p += 3;
      }
    }
    const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c <= size - 11; c += 1) {
        let h1 = true, h2 = true, v1 = true, v2 = true;
        for (let k = 0; k < 11; k += 1) {
          if (g[r][c + k] !== p1[k]) h1 = false;
          if (g[r][c + k] !== p2[k]) h2 = false;
          if (g[c + k][r] !== p1[k]) v1 = false;
          if (g[c + k][r] !== p2[k]) v2 = false;
        }
        if (h1 || h2) p += 40;
        if (v1 || v2) p += 40;
      }
    }
    let dark = 0;
    for (let r = 0; r < size; r += 1) for (let c = 0; c < size; c += 1) if (g[r][c]) dark += 1;
    p += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
    return p;
  };
  let bestGrid = null;
  let bestScore = Infinity;
  for (let m = 0; m < 8; m += 1) {
    const g = mod.map((row, r) => row.map((v, c) => (res[r][c] ? v : v ^ (maskFn[m](r, c) ? 1 : 0))));
    applyFormat(g, m);
    const sc = penalty(g);
    if (sc < bestScore) {
      bestScore = sc;
      bestGrid = g;
    }
  }
  return bestGrid;
}

function renderQrSvg(text, pxSize = 180) {
  const grid = makeQrMatrix(text);
  const size = grid.length;
  const margin = 2;
  const vb = size + margin * 2;
  const rects = [];
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (grid[r][c]) rects.push(`<rect x="${c + margin}" y="${r + margin}" width="1" height="1"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vb} ${vb}" width="${pxSize}" height="${pxSize}" shape-rendering="crispEdges"><rect width="${vb}" height="${vb}" fill="#ffffff"/><g fill="#0f172a">${rects.join('')}</g></svg>`;
}

function renderQrTerminal(text) {
  const grid = makeQrMatrix(text);
  const n = grid.length;
  const pad = 1;
  const total = n + pad * 2;
  const get = (r, c) => {
    const rr = r - pad;
    const cc = c - pad;
    if (rr < 0 || rr >= n || cc < 0 || cc >= n) return 0;
    return grid[rr][cc];
  };
  const lines = [];
  for (let r = 0; r < total; r += 2) {
    let line = '  ';
    for (let c = 0; c < total; c += 1) {
      const top = get(r, c);
      const bot = r + 1 < total ? get(r + 1, c) : 0;
      if (top && bot) line += '█';
      else if (top && !bot) line += '▀';
      else if (!top && bot) line += '▄';
      else line += ' ';
    }
    lines.push(line);
  }
  return lines.join('\n');
}

function getLocalQrPopupHtml(port, lanIps) {
  const initialLan = JSON.stringify(lanIps);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>The Wizz Computers · Phone QR &amp; Connection Monitor (:${port})</title>
<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/2.0.4/qrcode.min.js"></script>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; background: #f8fafc; color: #0f172a; }
  header { background: #ffffff; border-bottom: 1px solid #e2e8f0; padding: 14px 20px; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; position: sticky; top: 0; z-index: 10; }
  h1 { margin: 0; font-size: 16px; font-weight: 700; letter-spacing: -0.01em; }
  .meta-line { font-size: 12px; color: #475569; font-family: ui-monospace, monospace; margin-top: 2px; }
  .status-ok { color: #047857; font-weight: 600; }
  .header-actions { display: flex; align-items: center; gap: 8px; }
  .btn { min-height: 36px; padding: 7px 13px; border-radius: 8px; border: 1px solid #cbd5e1; background: #ffffff; color: #0f172a; font-size: 12px; font-weight: 600; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; }
  .btn:hover { background: #f1f5f9; }
  .btn.dark { background: #0f172a; color: #ffffff; border-color: #0f172a; }
  .btn.dark:hover { background: #1e293b; }
  main { max-width: 1080px; margin: 0 auto; padding: 20px 20px 32px; display: flex; flex-direction: column; gap: 18px; }
  .hero { display: grid; grid-template-columns: 320px 1fr; gap: 18px; align-items: stretch; }
  @media (max-width: 820px) { .hero { grid-template-columns: 1fr; } }
  .qr-hero-card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 20px; display: flex; flex-direction: column; align-items: center; text-align: center; gap: 12px; }
  .qr-frame { width: 244px; height: 244px; border: 1px solid #e2e8f0; border-radius: 12px; background: #ffffff; display: flex; align-items: center; justify-content: center; padding: 6px; cursor: zoom-in; }
  .qr-frame img { width: 228px; height: 228px; display: block; object-fit: contain; }
  .status-hero-card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 20px; display: flex; flex-direction: column; justify-content: space-between; gap: 16px; }
  .detector { border-radius: 12px; border: 1px solid #e2e8f0; background: #f8fafc; padding: 16px 18px; display: flex; align-items: center; justify-content: space-between; gap: 12px; transition: all 0.2s ease; }
  .detector.connected { border-color: #10b981; background: #ecfdf5; }
  .detector-title { font-size: 16px; font-weight: 700; color: #0f172a; }
  .detector.connected .detector-title { color: #065f46; }
  .detector-sub { font-size: 13px; color: #475569; margin-top: 3px; }
  .detector.connected .detector-sub { color: #047857; }
  .slots-row { display: flex; flex-wrap: wrap; gap: 8px; }
  .slot-chip { font-size: 12px; font-weight: 600; padding: 6px 10px; border-radius: 8px; border: 1px solid #e2e8f0; background: #f8fafc; color: #475569; }
  .slot-chip.signed { border-color: #10b981; background: #ecfdf5; color: #065f46; }
  .ip-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .ip-btn { min-height: 30px; padding: 4px 10px; font-family: ui-monospace, monospace; font-size: 12px; border-radius: 6px; border: 1px solid #cbd5e1; background: #ffffff; color: #334155; cursor: pointer; }
  .ip-btn.active { background: #0f172a; color: #ffffff; border-color: #0f172a; }
  .bar { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px 14px; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; font-size: 13px; }
  .tunnel-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; flex: 1; justify-content: flex-end; }
  .input { min-height: 36px; padding: 0 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-family: ui-monospace, monospace; font-size: 12px; color: #0f172a; min-width: 240px; flex: 1; max-width: 380px; }
  .paste-box { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; display: none; flex-direction: column; gap: 10px; }
  .paste-box.open { display: flex; }
  textarea { width: 100%; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; font-family: ui-monospace, monospace; font-size: 12px; background: #f8fafc; resize: vertical; }
  .tabs-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; border-bottom: 1px solid #e2e8f0; padding-bottom: 12px; }
  .tab-btn { min-height: 36px; padding: 6px 12px; border-radius: 8px; border: 1px solid #cbd5e1; background: #ffffff; color: #334155; font-size: 12px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
  .tab-btn:hover { background: #f1f5f9; }
  .tab-btn.active { background: #0f172a; color: #ffffff; border-color: #0f172a; }
  .tab-count { font-family: ui-monospace, monospace; font-size: 11px; color: #64748b; }
  .tab-btn.active .tab-count { color: #cbd5e1; }
  .peers-panel { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
  .peers-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px; border-bottom: 1px solid #f1f5f9; padding-bottom: 8px; }
  .peers-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 10px; }
  .peer-card { border: 1px solid #cbd5e1; background: #f8fafc; border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; }
  .peer-card.phone { border-color: #6ee7b7; background: #ecfdf5; }
  .peer-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
  .peer-device { font-size: 12.5px; font-weight: 700; color: #0f172a; }
  .peer-app { font-family: ui-monospace, monospace; font-size: 11px; color: #475569; }
  .peer-meta { font-family: ui-monospace, monospace; font-size: 11px; color: #334155; word-break: break-all; }
  .pulled-pre { margin: 0; font-family: ui-monospace, monospace; font-size: 11px; background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px; padding: 10px; color: #064e3b; white-space: pre-wrap; word-break: break-all; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(410px, 1fr)); gap: 14px; }
  .empty-tab { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px; text-align: center; font-size: 12px; color: #64748b; }
  .card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; display: flex; gap: 14px; align-items: flex-start; }
  .card.primary { border-color: #0f172a; box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08); }
  .qr-btn { border: 1px solid #e2e8f0; border-radius: 8px; background: #ffffff; padding: 4px; cursor: zoom-in; flex-shrink: 0; width: 138px; height: 138px; display: flex; align-items: center; justify-content: center; }
  .qr-btn img { width: 128px; height: 128px; display: block; object-fit: contain; }
  .meta { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 6px; }
  .title-row { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .title { font-weight: 700; font-size: 14px; }
  .rec { font-size: 11px; font-weight: 700; color: #b45309; white-space: nowrap; }
  .sub { font-size: 12px; color: #64748b; line-height: 1.4; }
  .val { font-family: ui-monospace, monospace; font-size: 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px 10px; word-break: break-all; color: #0f172a; width: 100%; }
  .note { font-family: ui-monospace, monospace; font-size: 11px; color: #64748b; }
  .card-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 2px; }
  .modal { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.85); display: none; align-items: center; justify-content: center; padding: 20px; z-index: 50; }
  .modal.open { display: flex; }
  .modal-card { background: #ffffff; border-radius: 16px; padding: 22px; max-width: 400px; width: 100%; text-align: center; display: flex; flex-direction: column; gap: 14px; }
  .modal-card img { width: 280px; height: 280px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; object-fit: contain; }
  .wizzmail-panel { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
  .wizzmail-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; }
  .wm-field { display: flex; flex-direction: column; gap: 4px; font-size: 11.5px; color: #475569; font-weight: 600; }
  .wm-field input, .wm-field select { min-height: 34px; padding: 0 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 12.5px; color: #0f172a; background: #ffffff; font-family: inherit; }
  .wm-badge { font-family: ui-monospace, monospace; font-size: 11px; padding: 4px 8px; border-radius: 6px; border: 1px solid #e2e8f0; background: #f8fafc; color: #475569; }
  .wm-badge.ok { border-color: #10b981; background: #ecfdf5; color: #065f46; }
</style>
</head>
<body>
  <header>
    <div>
      <h1>The Wizz Computers · Phone Signer QR</h1>
      <div class="meta-line">
        <span id="connStatus" class="status-ok">Bridge Active :${port}</span>
        <span> · </span>
        <span id="peerCounts">0 phone / 0 desktop</span>
      </div>
    </div>
    <div class="header-actions">
      <button type="button" class="btn" id="togglePasteBtn">Terminal Data</button>
      <a class="btn" href="/report" target="_blank" rel="noreferrer">Data Report (Chart.js)</a>
      <a class="btn dark" href="/sign" target="_blank" rel="noreferrer">Test Phone Pad</a>
    </div>
  </header>

  <main>
    <section class="hero">
      <div class="qr-hero-card">
        <div style="font-size:13px;font-weight:700;">Scan with Phone Camera</div>
        <div class="qr-frame" id="primaryQrFrame" title="Click to enlarge QR code">
          <img id="primaryQrImg" src="" alt="Phone Signer QR Code" />
        </div>
        <code id="primaryQrUrl" class="val"></code>
        <div style="display:flex;gap:8px;width:100%;justify-content:center;">
          <button type="button" class="btn" id="copyPrimaryBtn">Copy Phone URL</button>
          <button type="button" class="btn" id="zoomPrimaryBtn">Fullscreen QR</button>
        </div>
      </div>

      <div class="status-hero-card">
        <div id="detectorCard" class="detector">
          <div>
            <div id="detectorTitle" class="detector-title">Waiting for phone to scan QR...</div>
            <div id="detectorSub" class="detector-sub">Open camera on phone and scan the QR code on the left (same Wi-Fi network).</div>
          </div>
          <div id="detectorCount" style="font-family:ui-monospace,monospace;font-size:13px;font-weight:700;white-space:nowrap;">0 phones</div>
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;">
          <div style="font-size:12px;font-weight:600;color:#475569;">Synced Ticket &amp; Live Signatures</div>
          <div id="ticketSummary" style="font-size:13px;color:#0f172a;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;">
            Waiting for ticket sync from CRM or Studio...
          </div>
          <div id="slotsRow" class="slots-row"></div>
        </div>

        <div style="display:flex;flex-direction:column;gap:6px;">
          <div style="font-size:12px;font-weight:600;color:#475569;">Select Primary Network IP for QR</div>
          <div id="ipSelector" class="ip-row"></div>
        </div>
      </div>
    </section>

    <section class="peers-panel">
      <div class="peers-head">
        <div>
          <strong style="font-size:13px;">Who&apos;s Connected (/sign &amp; Desktop Peers)</strong>
          <div style="font-size:11.5px;color:#64748b;">Shows live /sign phones, device/browser, IP, scanned host, and active slot or signer name.</div>
        </div>
        <span id="peersSummary" style="font-family:ui-monospace,monospace;font-size:11.5px;color:#475569;">0 /sign phones · 0 desktop</span>
      </div>
      <div id="peersGrid" class="peers-grid"></div>
    </section>

    <section class="wizzmail-panel">
      <div class="peers-head">
        <div>
          <strong style="font-size:13px;">WizzMail Signer Vault (Local PC Only · Never Stored in Browser)</strong>
          <div style="font-size:11.5px;color:#64748b;">CRM Ticket Helper pulls these settings from your running signer automatically so no email credentials sit in browser storage.</div>
        </div>
        <span id="wmStatusBadge" class="wm-badge">Checking signer...</span>
      </div>
      <div class="wizzmail-grid">
        <label class="wm-field">Your WizzMail (From)
          <input id="wmUserInput" type="email" placeholder="you@wizztt.com" autocomplete="off" />
        </label>
        <label class="wm-field">SMTP Host
          <input id="wmHostInput" type="text" placeholder="mail.wizztt.com" autocomplete="off" />
        </label>
        <label class="wm-field">SMTP Port
          <select id="wmPortSelect">
            <option value="465">465 (SSL/TLS)</option>
            <option value="587">587 (STARTTLS)</option>
          </select>
        </label>
        <label class="wm-field">WizzMail Webmail URL
          <input id="wmWebUrlInput" type="url" placeholder="https://mail.wizztt.com:2096/" autocomplete="off" />
        </label>
        <label class="wm-field">WizzMail Password
          <input id="wmPassInput" type="password" placeholder="Enter password to save on signer" autocomplete="new-password" />
        </label>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
        <span id="wmMsg" style="font-size:12px;color:#475569;">Stored privately on this machine with owner-only file permissions.</span>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn" id="wmClearBtn">Clear Saved</button>
          <button type="button" class="btn dark" id="wmSaveBtn">Save on Signer</button>
        </div>
      </div>
    </section>

    <div class="bar">
      <div style="display:flex;flex-direction:column;gap:2px;">
        <div style="font-weight:600;">Pulled Terminal Endpoints &amp; QR Categories</div>
        <div id="terminalSourceNote" style="font-size:11.5px;color:#047857;">Auto-pulling live terminal output from bridge...</div>
      </div>
      <div class="tunnel-bar">
        <input id="tunnelInput" class="input" type="text" placeholder="Optional Tunnel URL (e.g. https://...trycloudflare.com)" />
      </div>
    </div>

    <div id="pasteBox" class="paste-box">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong style="font-size:13px;">Pulled Terminal Data (sign.mjs / bridge)</strong>
        <button type="button" class="btn" id="clearPasteBtn">Use Live Pulled Terminal</button>
      </div>
      <pre id="pulledTerminalPreview" class="pulled-pre"></pre>
      <textarea id="pasteInput" rows="3" placeholder="Optional override: paste custom console lines from node sign.mjs..."></textarea>
    </div>

    <div id="categoryTabs" class="tabs-bar" role="tablist" aria-label="Endpoint QR categories"></div>
    <div id="sectionsGrid" class="grid"></div>
  </main>

  <div id="zoomModal" class="modal" role="dialog" aria-modal="true">
    <div class="modal-card">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong id="zoomTitle" style="font-size:15px;">Scan QR Code</strong>
        <button type="button" class="btn" id="closeModalBtn">Close</button>
      </div>
      <img id="zoomImg" src="" alt="Enlarged QR" />
      <code id="zoomVal" class="val"></code>
    </div>
  </div>

<script>
(() => {
  const PORT = ${port};
  const SLOTS = [
    { key: 'customer', label: 'Customer' },
    { key: 'personnel', label: 'Wizz Personnel' }
  ];
  const CATEGORIES = [
    { id: 'wifi', label: 'Phone Wi-Fi Sign' },
    { id: 'browser', label: 'Browser QR Page' },
    { id: 'localhost', label: 'Localhost Bridge' },
    { id: 'tunnel', label: 'Tunnel Upstream' },
    { id: 'websocket', label: 'WebSocket URL' },
    { id: 'adb', label: 'Phone USB (ADB)' },
    { id: 'all', label: 'All' }
  ];
  let lanIps = ${initialLan};
  let selectedIp = lanIps[0] || 'localhost';
  let activeCategory = 'wifi';
  let latestSignatures = {};
  let latestRetrySlot = null;
  let latestTicket = null;
  let latestDisclaimerAcceptance = null;
  let liveTerminalOutput = '';
  let latestPeers = [];
  let maxDevices = 2;

  const grid = document.getElementById('sectionsGrid');
  const categoryTabsEl = document.getElementById('categoryTabs');
  const tunnelInput = document.getElementById('tunnelInput');
  const pasteBox = document.getElementById('pasteBox');
  const pasteInput = document.getElementById('pasteInput');
  const pulledTerminalPreview = document.getElementById('pulledTerminalPreview');
  const terminalSourceNote = document.getElementById('terminalSourceNote');
  const togglePasteBtn = document.getElementById('togglePasteBtn');
  const clearPasteBtn = document.getElementById('clearPasteBtn');
  const zoomModal = document.getElementById('zoomModal');
  const zoomImg = document.getElementById('zoomImg');
  const zoomTitle = document.getElementById('zoomTitle');
  const zoomVal = document.getElementById('zoomVal');
  const connStatus = document.getElementById('connStatus');
  const peerCounts = document.getElementById('peerCounts');
  const peersSummary = document.getElementById('peersSummary');
  const peersGrid = document.getElementById('peersGrid');
  const ticketSummary = document.getElementById('ticketSummary');
  const detectorCard = document.getElementById('detectorCard');
  const detectorTitle = document.getElementById('detectorTitle');
  const detectorSub = document.getElementById('detectorSub');
  const detectorCount = document.getElementById('detectorCount');
  const slotsRow = document.getElementById('slotsRow');
  const ipSelector = document.getElementById('ipSelector');
  const primaryQrImg = document.getElementById('primaryQrImg');
  const primaryQrUrl = document.getElementById('primaryQrUrl');
  const copyPrimaryBtn = document.getElementById('copyPrimaryBtn');
  const zoomPrimaryBtn = document.getElementById('zoomPrimaryBtn');
  const primaryQrFrame = document.getElementById('primaryQrFrame');

  try {
    tunnelInput.value = localStorage.getItem('wizz.desktop.tunnel') || '';
  } catch {}

  function makeClientQrSrc(text, cellSize, margin) {
    try {
      if (typeof window.qrcode === 'function') {
        const qr = window.qrcode(0, 'M');
        qr.addData(String(text || ''));
        qr.make();
        let svg = qr.createSvgTag({ cellSize: cellSize || 5, margin: margin || 10 });
        if (!svg.includes('xmlns=')) {
          svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
        }
        return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      }
    } catch {}
    return '/api/qr.svg?url=' + encodeURIComponent(text);
  }

  function getPrimaryUrl() {
    const tVal = (tunnelInput.value || '').trim().replace(/\\/+$/, '');
    if (tVal && /^https?:\\/\\//i.test(tVal)) {
      return tVal.endsWith('/sign') ? tVal : tVal + '/sign';
    }
    return 'http://' + selectedIp + ':' + PORT + '/sign';
  }

  function renderPrimaryHero() {
    const target = getPrimaryUrl();
    const svgSrc = makeClientQrSrc(target, 6, 12);
    primaryQrImg.src = svgSrc;
    primaryQrUrl.textContent = target;
    const openZoom = () => {
      zoomTitle.textContent = 'Scan with Phone Camera';
      zoomImg.src = makeClientQrSrc(target, 7, 14);
      zoomVal.textContent = target;
      zoomModal.classList.add('open');
    };
    primaryQrFrame.onclick = openZoom;
    zoomPrimaryBtn.onclick = openZoom;

    ipSelector.innerHTML = '';
    const choices = lanIps.length ? lanIps : ['localhost'];
    for (const ip of choices) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ip-btn' + (selectedIp === ip ? ' active' : '');
      btn.textContent = ip;
      btn.onclick = () => {
        selectedIp = ip;
        renderPrimaryHero();
      };
      ipSelector.appendChild(btn);
    }
  }

  function renderSlots() {
    slotsRow.innerHTML = '';
    for (const s of SLOTS) {
      const entry = latestSignatures[s.key];
      const chip = document.createElement('div');
      const isRetry = !entry && latestRetrySlot === s.key;
      chip.className = 'slot-chip' + (entry ? ' signed' : '');
      if (isRetry) {
        chip.style.borderColor = '#f59e0b';
        chip.style.background = '#fffbeb';
        chip.style.color = '#92400e';
      }
      chip.textContent = (entry ? '✓ ' : isRetry ? '↻ Retry: ' : '') + s.label + (entry && entry.signerName ? ' (' + entry.signerName + ')' : '');
      slotsRow.appendChild(chip);
    }
    const discs = latestTicket && Array.isArray(latestTicket.disclaimers) ? latestTicket.disclaimers : [];
    if (discs.length > 0) {
      const accepted = Boolean(
        latestDisclaimerAcceptance &&
        latestDisclaimerAcceptance.accepted === true &&
        latestDisclaimerAcceptance.hash === latestTicket.disclaimerHash &&
        String(latestDisclaimerAcceptance.ticketId || '') === String(latestTicket.ticketId || '')
      );
      const discChip = document.createElement('div');
      discChip.className = 'slot-chip' + (accepted ? ' signed' : '');
      if (!accepted) {
        discChip.style.borderColor = '#f59e0b';
        discChip.style.background = '#fffbeb';
        discChip.style.color = '#92400e';
      }
      discChip.textContent = accepted
        ? '✓ Disclaimers Accepted (' + discs.length + ')'
        : '⚠ Disclaimers Pending (' + discs.length + ')';
      slotsRow.appendChild(discChip);
    }
  }

  function renderPeers(peers) {
    latestPeers = Array.isArray(peers) ? peers : [];
    const phoneList = latestPeers.filter((p) => p.role === 'phone');
    const desktopList = latestPeers.filter((p) => p.role !== 'phone');
    peersSummary.textContent = phoneList.length + ' / ' + maxDevices + ' /sign devices · ' + desktopList.length + ' desktop';
    peersGrid.innerHTML = '';
    if (latestPeers.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-tab';
      empty.textContent = 'No /sign phones or desktop helpers connected yet.';
      peersGrid.appendChild(empty);
      return;
    }
    for (const p of latestPeers) {
      const card = document.createElement('div');
      card.className = 'peer-card' + (p.role === 'phone' ? ' phone' : '');
      const top = document.createElement('div');
      top.className = 'peer-top';
      const left = document.createElement('div');
      const dev = document.createElement('div');
      dev.className = 'peer-device';
      dev.textContent = p.device || (p.role === 'phone' ? 'Phone Browser' : 'Desktop Browser');
      const app = document.createElement('div');
      app.className = 'peer-app';
      const appLabel = p.clientApp === 'crm-helper' ? 'CRM Ticket Helper' : (p.clientApp || p.page || p.role);
      app.textContent = appLabel + ' · ' + String(p.transport || 'http').toUpperCase();
      left.appendChild(dev);
      left.appendChild(app);
      const right = document.createElement('div');
      right.style.display = 'flex';
      right.style.alignItems = 'center';
      right.style.gap = '6px';
      const timeEl = document.createElement('span');
      timeEl.className = 'peer-app';
      const ts = Date.parse(p.lastSeenAt || '');
      const sec = Number.isFinite(ts) ? Math.max(0, Math.round((Date.now() - ts) / 1000)) : 0;
      timeEl.textContent = sec < 4 ? 'Just now' : sec < 60 ? sec + 's ago' : Math.round(sec / 60) + 'm ago';
      right.appendChild(timeEl);
      if (p.role === 'phone' && p.cid) {
        const kickBtn = document.createElement('button');
        kickBtn.type = 'button';
        kickBtn.className = 'btn';
        kickBtn.style.minHeight = '24px';
        kickBtn.style.padding = '2px 8px';
        kickBtn.style.fontSize = '11px';
        kickBtn.textContent = 'Disconnect';
        kickBtn.onclick = async () => {
          try {
            await fetch('/api/signature/disconnect', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ cid: p.cid })
            });
            refreshStatus();
          } catch {}
        };
        right.appendChild(kickBtn);
      }
      top.appendChild(left);
      top.appendChild(right);
      card.appendChild(top);

      const meta = document.createElement('div');
      meta.className = 'peer-meta';
      meta.textContent = 'IP: ' + (p.ip || '127.0.0.1') + (p.host ? ' · Host: ' + p.host : '') + ' · ID: ' + p.cid;
      card.appendChild(meta);

      if (p.activeSlot || p.signerName) {
        const extra = document.createElement('div');
        extra.style.fontSize = '12px';
        extra.style.color = '#0f172a';
        const parts = [];
        if (p.activeSlot) parts.push('Slot: ' + p.activeSlot);
        if (p.signerName) parts.push('Name: ' + p.signerName);
        extra.textContent = parts.join(' · ');
        card.appendChild(extra);
      }
      peersGrid.appendChild(card);
    }
  }

  function applyPresence(clients, peers, msgMax) {
    if (Number.isFinite(Number(msgMax)) && Number(msgMax) > 0) {
      maxDevices = Number(msgMax);
    }
    if (clients) {
      const phones = Number(clients.phone || 0);
      const desktops = Number(clients.desktop || 0);
      peerCounts.textContent = phones + ' / ' + maxDevices + ' phones · ' + desktops + ' desktop';
      detectorCount.textContent = phones + ' / ' + maxDevices + ' max';
      const phoneList = Array.isArray(peers) ? peers.filter((p) => p.role === 'phone') : [];
      if (phones > 0) {
        detectorCard.className = 'detector connected';
        detectorTitle.textContent = phones >= maxDevices ? 'Max Devices Connected (' + phones + '/' + maxDevices + ')' : 'Phone Connected!';
        if (phoneList.length > 0) {
          const summary = phoneList.map((p) => (p.device || 'Phone') + ' (' + (p.ip || 'LAN') + ')').join(', ');
          detectorSub.textContent = 'Connected on /sign: ' + summary;
        } else {
          detectorSub.textContent = phones + ' phone device(s) connected on /sign and ready to sign.';
        }
      } else {
        detectorCard.className = 'detector';
        detectorTitle.textContent = 'Waiting for phone to scan QR...';
        detectorSub.textContent = 'Open camera on phone and scan the QR code on the left (up to ' + maxDevices + ' devices).';
      }
    }
    if (Array.isArray(peers)) {
      renderPeers(peers);
    }
  }

  function applyStatePayload(st) {
    if (!st) return;
    if (st.clients || Array.isArray(st.peers) || st.maxDevices) {
      applyPresence(st.clients, st.peers, st.maxDevices);
    }
    if (typeof st.terminalOutput === 'string' && st.terminalOutput !== liveTerminalOutput) {
      liveTerminalOutput = st.terminalOutput;
      pulledTerminalPreview.textContent = liveTerminalOutput;
      renderGrid();
    }
    if ('lastRetrySlot' in st) {
      latestRetrySlot = st.lastRetrySlot || null;
      renderSlots();
    }
    if (st.signatures) {
      latestSignatures = st.signatures;
      renderSlots();
    }
    if ('disclaimerAcceptance' in st) {
      latestDisclaimerAcceptance = st.disclaimerAcceptance || null;
      renderSlots();
    }
    if (st.ticket) {
      const t = st.ticket;
      latestTicket = t;
      ticketSummary.textContent = '';
      ticketSummary.appendChild(document.createTextNode('Ticket '));
      const strong = document.createElement('strong');
      strong.textContent = t.ticketId || 'New';
      ticketSummary.appendChild(strong);
      const rest = (t.customer ? ' — ' + t.customer : '') + (t.device ? ' · ' + t.device : '');
      if (rest) ticketSummary.appendChild(document.createTextNode(rest));
      renderSlots();
    }
  }

  function parseTerminalOutput(raw) {
    const out = [];
    const seen = new Set();
    const push = (s) => {
      const k = s.title + '|' + s.value;
      if (seen.has(k)) return;
      seen.add(k);
      out.push(s);
    };
    for (const rawLine of raw.split(/\\r?\\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      let m = line.match(/Browser\\s+QR\\s+Page\\s*:\\s*(https?:\\/\\/\\S+)/i);
      if (m) {
        const u = m[1].replace(/[.,;]+$/, '');
        push({ category: 'browser', title: 'Browser QR Page', subtitle: 'Desktop QR & live phone connection monitor page.', value: u, qrValue: u, primary: false });
        continue;
      }
      m = line.match(/Localhost\\s+Bridge\\s*:\\s*(https?:\\/\\/\\S+)/i);
      if (m) {
        const u = m[1].replace(/[.,;]+$/, '');
        push({ category: 'localhost', title: 'Localhost Bridge', subtitle: 'Desktop browser & Tampermonkey helper endpoint.', value: u, qrValue: u, primary: false });
        continue;
      }
      m = line.match(/(?:Tunnel\\s+Upstream|Tunnel\\s+URL|Public\\s+URL)\\s*:\\s*(https?:\\/\\/\\S+)/i);
      if (m) {
        const u = m[1].replace(/[.,;]+$/, '');
        const pub = !/^https?:\\/\\/(localhost|127\\.0\\.0\\.1)/i.test(u);
        push({ category: 'tunnel', title: pub ? 'Public Tunnel URL' : 'Tunnel Upstream', subtitle: pub ? 'Scannable over cellular or remote Wi-Fi.' : 'Local upstream target passed into tunnel.', value: u, qrValue: u, primary: pub });
        continue;
      }
      m = line.match(/WebSocket\\s+URL\\s*:\\s*(wss?:\\/\\/\\S+)/i);
      if (m) {
        const u = m[1].replace(/[.,;]+$/, '');
        push({ category: 'websocket', title: 'WebSocket URL', subtitle: 'Live bidirectional signature sync socket.', value: u, qrValue: u, primary: false });
        continue;
      }
      m = line.match(/Phone\\s+(?:URL|Wi-Fi\\s+Sign)\\s*:\\s*(https?:\\/\\/\\S+)/i);
      if (m) {
        const u = m[1].replace(/[.,;]+$/, '');
        const host = u.replace(/^https?:\\/\\//, '').split('/')[0];
        const isTen = /:\\/\\/10\\.0\\./.test(u);
        push({ category: 'wifi', title: 'Phone Wi-Fi Sign (' + host + ')', subtitle: isTen ? 'Primary 10.0.x.x Wi-Fi endpoint — scan with phone camera.' : 'LAN Wi-Fi endpoint — scan with phone camera.', value: u, qrValue: u, primary: isTen });
        continue;
      }
      m = line.match(/Phone\\s+USB\\s*\\(ADB\\)\\s*:\\s*(adb\\s+.+)/i);
      if (m) {
        const cmd = m[1].trim();
        push({ category: 'adb', title: 'Phone USB (ADB)', subtitle: 'Run via USB debugging to forward port ' + PORT + ' over cable.', value: cmd, qrValue: null, primary: false });
        continue;
      }
      m = line.match(/(https?:\\/\\/[^\\s"'<>]+|wss?:\\/\\/[^\\s"'<>]+)/i);
      if (m) {
        const u = m[1].replace(/[.,;]+$/, '');
        const cat = u.startsWith('ws')
          ? 'websocket'
          : /^https?:\\/\\/(localhost|127\\.0\\.0\\.1)/i.test(u)
          ? 'localhost'
          : /^https?:\\/\\/(10\\.|192\\.168\\.|172\\.)/i.test(u)
          ? 'wifi'
          : 'tunnel';
        push({ category: cat, title: cat === 'wifi' ? 'Phone Wi-Fi Sign' : 'Endpoint URL', subtitle: 'Detected endpoint URL', value: u, qrValue: u, primary: cat === 'wifi' || cat === 'tunnel' });
      }
    }
    return out;
  }

  function buildLiveSections() {
    const out = [];
    out.push({
      category: 'browser',
      title: 'Browser QR Page',
      subtitle: 'Desktop QR & live phone connection monitor page.',
      value: 'http://127.0.0.1:' + PORT + '/qr',
      qrValue: 'http://127.0.0.1:' + PORT + '/qr',
      primary: false
    });
    out.push({
      category: 'localhost',
      title: 'Localhost Bridge',
      subtitle: 'Desktop browser & Tampermonkey helper endpoint.',
      value: 'http://localhost:' + PORT,
      qrValue: 'http://localhost:' + PORT,
      primary: false
    });
    out.push({
      category: 'tunnel',
      title: 'Tunnel Upstream',
      subtitle: 'Local upstream passed to cloudflared / ngrok.',
      value: 'http://127.0.0.1:' + PORT,
      qrValue: 'http://127.0.0.1:' + PORT,
      primary: false
    });
    const tVal = (tunnelInput.value || '').trim().replace(/\\/+$/, '');
    if (tVal && /^https?:\\/\\//i.test(tVal)) {
      const signT = tVal.endsWith('/sign') ? tVal : tVal + '/sign';
      out.push({
        category: 'tunnel',
        title: 'Public Tunnel URL',
        subtitle: 'External tunnel endpoint — works on phone cellular or any Wi-Fi.',
        value: signT,
        qrValue: signT,
        primary: true
      });
    }
    out.push({
      category: 'websocket',
      title: 'WebSocket URL',
      subtitle: 'Real-time bidirectional signature sync socket.',
      value: 'ws://localhost:' + PORT + '/ws',
      qrValue: 'ws://localhost:' + PORT + '/ws',
      primary: false
    });
    for (const ip of lanIps) {
      const signUrl = 'http://' + ip + ':' + PORT + '/sign';
      const isTen = ip.startsWith('10.0.');
      out.push({
        category: 'wifi',
        title: 'Phone Wi-Fi Sign (' + ip + ')',
        subtitle: isTen ? 'Primary 10.0.x.x Wi-Fi endpoint — scan directly with phone camera.' : 'LAN Wi-Fi endpoint on port ' + PORT + '.',
        value: signUrl,
        qrValue: signUrl,
        primary: isTen
      });
    }
    out.push({
      category: 'adb',
      title: 'Phone USB (ADB)',
      subtitle: 'Run via USB debugging to forward localhost:' + PORT + ' over cable.',
      value: 'adb reverse tcp:' + PORT + ' tcp:' + PORT,
      qrValue: null,
      primary: false
    });
    return out;
  }

  function renderCategoryTabs(allSections) {
    const counts = { wifi: 0, browser: 0, localhost: 0, tunnel: 0, websocket: 0, adb: 0, all: allSections.length };
    for (const s of allSections) {
      if (s.category && s.category in counts) counts[s.category] += 1;
    }
    categoryTabsEl.innerHTML = '';
    for (const cat of CATEGORIES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      const isAct = activeCategory === cat.id;
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
      btn.className = 'tab-btn' + (isAct ? ' active' : '');
      const labelSpan = document.createElement('span');
      labelSpan.textContent = cat.label;
      const countSpan = document.createElement('span');
      countSpan.className = 'tab-count';
      countSpan.textContent = String(counts[cat.id] || 0);
      btn.appendChild(labelSpan);
      btn.appendChild(countSpan);
      btn.onclick = () => {
        activeCategory = cat.id;
        renderGrid();
      };
      categoryTabsEl.appendChild(btn);
    }
  }

  function renderGrid() {
    const pasted = (pasteInput.value || '').trim();
    const pulled = (liveTerminalOutput || '').trim();
    const tVal = (tunnelInput.value || '').trim().replace(/\\/+$/, '');
    let allSections;
    if (pasted) {
      allSections = parseTerminalOutput(pasted);
      terminalSourceNote.textContent = 'Using custom pasted terminal lines';
    } else if (pulled) {
      const combinedText = tVal && /^https?:\\/\\//i.test(tVal) ? pulled + '\\nTunnel URL : ' + tVal : pulled;
      allSections = parseTerminalOutput(combinedText);
      terminalSourceNote.textContent = 'Pulled automatically from live terminal output (' + allSections.length + ' endpoints)';
    } else {
      allSections = buildLiveSections();
      terminalSourceNote.textContent = 'Built from live bridge endpoints';
    }
    renderCategoryTabs(allSections);
    const sections = activeCategory === 'all'
      ? allSections
      : allSections.filter((s) => s.category === activeCategory);
    grid.innerHTML = '';
    if (sections.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-tab';
      empty.textContent = 'No endpoints in this category from the current output. Switch tabs above or select All.';
      grid.appendChild(empty);
      return;
    }
    for (const s of sections) {
      const card = document.createElement('div');
      card.className = 'card' + (s.primary ? ' primary' : '');

      let qrBtn = null;
      if (s.qrValue) {
        const svgUrl = makeClientQrSrc(s.qrValue, 5, 8);
        qrBtn = document.createElement('button');
        qrBtn.type = 'button';
        qrBtn.className = 'qr-btn';
        qrBtn.title = 'Click to enlarge QR code';
        qrBtn.onclick = () => {
          zoomTitle.textContent = s.title;
          zoomImg.src = makeClientQrSrc(s.qrValue, 7, 14);
          zoomVal.textContent = s.qrValue;
          zoomModal.classList.add('open');
        };
        const img = document.createElement('img');
        img.src = svgUrl;
        img.alt = 'QR code for ' + s.qrValue;
        qrBtn.appendChild(img);
        card.appendChild(qrBtn);
      }

      const meta = document.createElement('div');
      meta.className = 'meta';

      const titleRow = document.createElement('div');
      titleRow.className = 'title-row';
      const titleEl = document.createElement('div');
      titleEl.className = 'title';
      titleEl.textContent = s.title;
      titleRow.appendChild(titleEl);
      if (s.primary) {
        const recEl = document.createElement('span');
        recEl.className = 'rec';
        recEl.textContent = 'Recommended';
        titleRow.appendChild(recEl);
      }

      const subEl = document.createElement('div');
      subEl.className = 'sub';
      subEl.textContent = s.subtitle;

      const valEl = document.createElement('code');
      valEl.className = 'val';
      valEl.textContent = s.value;

      meta.appendChild(titleRow);
      meta.appendChild(subEl);
      meta.appendChild(valEl);

      const actions = document.createElement('div');
      actions.className = 'card-actions';
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn';
      copyBtn.textContent = s.value.startsWith('adb ') ? 'Copy Command' : 'Copy Endpoint';
      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(s.value);
          copyBtn.textContent = 'Copied!';
          setTimeout(() => { copyBtn.textContent = s.value.startsWith('adb ') ? 'Copy Command' : 'Copy Endpoint'; }, 1500);
        } catch {}
      };
      actions.appendChild(copyBtn);
      if (qrBtn) {
        const enlargeBtn = document.createElement('button');
        enlargeBtn.type = 'button';
        enlargeBtn.className = 'btn';
        enlargeBtn.textContent = 'Enlarge QR';
        enlargeBtn.onclick = qrBtn.onclick;
        actions.appendChild(enlargeBtn);
      }
      meta.appendChild(actions);

      card.appendChild(meta);
      grid.appendChild(card);
    }
  }

  copyPrimaryBtn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(getPrimaryUrl());
      copyPrimaryBtn.textContent = 'Copied!';
      setTimeout(() => { copyPrimaryBtn.textContent = 'Copy Phone URL'; }, 1500);
    } catch {}
  };
  togglePasteBtn.onclick = () => pasteBox.classList.toggle('open');
  clearPasteBtn.onclick = () => { pasteInput.value = ''; renderGrid(); };
  pasteInput.addEventListener('input', renderGrid);
  tunnelInput.addEventListener('input', () => {
    try { localStorage.setItem('wizz.desktop.tunnel', tunnelInput.value); } catch {}
    renderPrimaryHero();
    renderGrid();
  });
  document.getElementById('closeModalBtn').onclick = () => zoomModal.classList.remove('open');
  zoomModal.onclick = (e) => { if (e.target === zoomModal) zoomModal.classList.remove('open'); };

  function connectWs() {
    try {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(proto + '//' + location.host + '/ws?role=desktop&cid=qr-page&app=%2Fqr&page=%2Fqr');
      ws.onopen = () => {
        connStatus.textContent = 'Live WS :' + PORT;
        connStatus.className = 'status-ok';
        try {
          ws.send(JSON.stringify({ type: 'peer:hello', clientApp: '/qr', page: '/qr' }));
        } catch {}
      };
      ws.onmessage = (ev) => {
        try { applyStatePayload(JSON.parse(ev.data)); } catch {}
      };
      ws.onclose = () => {
        connStatus.textContent = 'Reconnecting :' + PORT + '...';
        connStatus.className = '';
        setTimeout(connectWs, 1500);
      };
    } catch {}
  }

  async function refreshStatus() {
    try {
      const [hRes, sRes] = await Promise.all([
        fetch('/health', { cache: 'no-store' }),
        fetch('/api/signature/state?role=desktop&cid=qr-page&app=%2Fqr&page=%2Fqr', { cache: 'no-store' })
      ]);
      if (hRes.ok) {
        const h = await hRes.json();
        if (typeof h.terminalOutput === 'string' && h.terminalOutput !== liveTerminalOutput) {
          liveTerminalOutput = h.terminalOutput;
          pulledTerminalPreview.textContent = liveTerminalOutput;
          renderGrid();
        }
        if (Array.isArray(h.lanIps) && JSON.stringify(h.lanIps) !== JSON.stringify(lanIps)) {
          lanIps = h.lanIps;
          if (!lanIps.includes(selectedIp)) selectedIp = lanIps[0] || 'localhost';
          renderPrimaryHero();
          renderGrid();
        }
      }
      if (sRes.ok) {
        applyStatePayload(await sRes.json());
      }
    } catch {}
  }

  const wmStatusBadge = document.getElementById('wmStatusBadge');
  const wmUserInput = document.getElementById('wmUserInput');
  const wmHostInput = document.getElementById('wmHostInput');
  const wmPortSelect = document.getElementById('wmPortSelect');
  const wmWebUrlInput = document.getElementById('wmWebUrlInput');
  const wmPassInput = document.getElementById('wmPassInput');
  const wmMsg = document.getElementById('wmMsg');
  const wmSaveBtn = document.getElementById('wmSaveBtn');
  const wmClearBtn = document.getElementById('wmClearBtn');

  function applyWizzmailStatus(st) {
    if (!st || !st.ok) return;
    if (st.configured) {
      wmStatusBadge.className = 'wm-badge ok';
      wmStatusBadge.textContent = 'Ready on Signer · ' + (st.defaultUser || 'env');
    } else {
      wmStatusBadge.className = 'wm-badge';
      wmStatusBadge.textContent = 'Not configured';
    }
    if (!wmUserInput.value && st.defaultUser) wmUserInput.value = st.defaultUser;
    if (!wmHostInput.value && st.defaultHost) wmHostInput.value = st.defaultHost;
    if (st.defaultPort) wmPortSelect.value = String(st.defaultPort);
    if (!wmWebUrlInput.value && st.webmailUrl) wmWebUrlInput.value = st.webmailUrl;
    wmPassInput.placeholder = st.hasPassword
      ? 'Saved on signer (leave blank to keep)'
      : 'Enter WizzMail password';
  }

  async function loadWizzmailStatus() {
    try {
      const r = await fetch('/api/email/status', { cache: 'no-store' });
      if (r.ok) applyWizzmailStatus(await r.json());
    } catch {}
  }

  wmSaveBtn.onclick = async () => {
    wmSaveBtn.disabled = true;
    wmMsg.style.color = '#475569';
    wmMsg.textContent = 'Saving to signer...';
    try {
      const r = await fetch('/api/email/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save',
          user: wmUserInput.value.trim(),
          host: wmHostInput.value.trim(),
          port: Number(wmPortSelect.value || 465),
          webmailUrl: wmWebUrlInput.value.trim(),
          pass: wmPassInput.value,
        }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.ok) throw new Error(data.error || ('HTTP ' + r.status));
      wmPassInput.value = '';
      applyWizzmailStatus(data);
      wmMsg.style.color = '#047857';
      wmMsg.textContent = 'Saved on signer! CRM Ticket Helper will pull these settings automatically.';
    } catch (err) {
      wmMsg.style.color = '#b91c1c';
      wmMsg.textContent = err && err.message ? err.message : 'Failed to save on signer';
    } finally {
      wmSaveBtn.disabled = false;
    }
  };

  wmClearBtn.onclick = async () => {
    wmClearBtn.disabled = true;
    try {
      const r = await fetch('/api/email/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear' }),
      });
      const data = await r.json().catch(() => ({}));
      wmUserInput.value = data.defaultUser || '';
      wmHostInput.value = data.defaultHost || 'mail.wizztt.com';
      wmPortSelect.value = String(data.defaultPort || 465);
      wmWebUrlInput.value = data.webmailUrl || 'https://mail.wizztt.com:2096/';
      wmPassInput.value = '';
      applyWizzmailStatus(data);
      wmMsg.style.color = '#475569';
      wmMsg.textContent = 'Cleared saved signer WizzMail file.';
    } catch {} finally {
      wmClearBtn.disabled = false;
    }
  };

  renderPrimaryHero();
  renderSlots();
  renderGrid();
  connectWs();
  refreshStatus();
  loadWizzmailStatus();
  setInterval(refreshStatus, 1200);
})();
</script>
</body>
</html>`;
}

async function main() {
  loadLocalEnvFiles();
  if (hasWizzmailSetupFlag()) {
    await runWizzmailCliSetup();
    if (process.argv.slice(2).includes('--wizzmail-only')) {
      return;
    }
  }
  const port = parseCliPort() || (hasPromptFlag() ? await promptForPort(DEFAULT_PORT) : DEFAULT_PORT);

  const server = http.createServer(async (req, res) => {
    setCorsHeaders(res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://localhost:${port}`);
    const pathname = reqUrl.pathname;

    if (req.method === 'GET' && (pathname === '/' || pathname === '/sign')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(getMobileSignPageHtml(port));
      return;
    }

    if (req.method === 'GET' && pathname === '/qr') {
      const lanIps = getLanAddresses();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(getLocalQrPopupHtml(port, lanIps));
      return;
    }

    if (req.method === 'GET' && pathname === '/report') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(getReportPageHtml(port));
      return;
    }

    if (req.method === 'GET' && pathname === '/api/profile') {
      const store = readRecordsStore();
      sendJson(res, 200, { ok: true, profile: store.profile || { myName: '', updatedAt: '' } });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/profile') {
      try {
        const body = await readJsonBody(req);
        const store = readRecordsStore();
        store.profile = {
          myName: String(body.myName || '').trim(),
          updatedAt: new Date().toISOString(),
        };
        const nextStore = writeRecordsStore(store);
        sendJson(res, 200, { ok: true, profile: nextStore.profile });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err && err.message ? err.message : 'Failed to save profile' });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/records') {
      const store = readRecordsStore();
      const queryObj = Object.fromEntries(reqUrl.searchParams.entries());
      const filtered = filterStoreRecords(store.records, queryObj);
      const branches = Array.from(new Set(store.records.map((r) => r.branch).filter(Boolean))).sort();
      const techs = Array.from(
        new Set(
          store.records.flatMap((r) => [r.techAssigned, r.loggedBy]).filter((x) => Boolean(x && x !== 'Unassigned'))
        )
      ).sort();
      sendJson(res, 200, {
        ok: true,
        filePath: activeRecordsStorePath,
        profile: store.profile || { myName: '', updatedAt: '' },
        totalRecords: store.records.length,
        filteredCount: filtered.length,
        branches,
        techs,
        summary: summarizeStoreRecords(filtered),
        records: filtered,
        presetsCount: store.presets.length,
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/records') {
      try {
        const body = await readJsonBody(req);
        const storeProfileChanged = typeof body.myName === 'string' && body.myName.trim();
        if (storeProfileChanged) {
          const store = readRecordsStore();
          if (store.profile.myName !== body.myName.trim()) {
            store.profile = { myName: body.myName.trim(), updatedAt: new Date().toISOString() };
            writeRecordsStore(store);
          }
        }
        const items = Array.isArray(body.items)
          ? body.items
          : body.record && typeof body.record === 'object'
          ? [body.record]
          : [body];
        const result = upsertStoreRecords(items);
        if (result.saved.length > 0) {
          console.log(
            `[JSON Logged] +${result.saved.length} record(s) (${result.saved.map((r) => r.ticketId + (r.techAssigned ? ' · ' + r.techAssigned : '')).join(', ')}) -> ${activeRecordsStorePath}`
          );
        }
        sendJson(res, 200, {
          ok: true,
          filePath: activeRecordsStorePath,
          savedCount: result.saved.length,
          totalRecords: result.store.records.length,
          saved: result.saved,
          summary: result.summary,
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err && err.message ? err.message : 'Failed to log records' });
      }
      return;
    }

    if ((req.method === 'PATCH' || req.method === 'PUT') && pathname === '/api/records') {
      try {
        const body = await readJsonBody(req);
        const targetId = String(body.id || reqUrl.searchParams.get('id') || '').trim();
        const store = readRecordsStore();
        const idx = store.records.findIndex((r) => r.id === targetId || r.recordKey === targetId || r.ticketId === targetId);
        if (idx < 0) {
          sendJson(res, 404, { ok: false, error: 'Record not found' });
          return;
        }
        const merged = normalizeRecordPayload(Object.assign({}, body, { id: store.records[idx].id }), store.records[idx]);
        store.records[idx] = merged;
        const nextStore = writeRecordsStore(store);
        broadcast({ type: 'records:update', totalRecords: nextStore.records.length, updatedAt: nextStore.updatedAt });
        sendJson(res, 200, { ok: true, record: merged, totalRecords: nextStore.records.length });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err && err.message ? err.message : 'Failed to update record' });
      }
      return;
    }

    if (req.method === 'DELETE' && pathname === '/api/records') {
      try {
        const store = readRecordsStore();
        const clearAll = reqUrl.searchParams.get('all') === 'true';
        const targetId = String(reqUrl.searchParams.get('id') || '').trim();
        if (clearAll) {
          store.records = [];
        } else if (targetId) {
          store.records = store.records.filter((r) => r.id !== targetId && r.recordKey !== targetId);
        } else {
          const body = await readJsonBody(req).catch(() => ({}));
          if (body && body.clearAll) store.records = [];
          else if (body && body.id) {
            const bid = String(body.id).trim();
            store.records = store.records.filter((r) => r.id !== bid && r.recordKey !== bid);
          }
        }
        const nextStore = writeRecordsStore(store);
        broadcast({ type: 'records:update', totalRecords: nextStore.records.length, updatedAt: nextStore.updatedAt });
        sendJson(res, 200, { ok: true, filePath: activeRecordsStorePath, totalRecords: nextStore.records.length });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err && err.message ? err.message : 'Failed to delete records' });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/export.json') {
      const store = readRecordsStore();
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="wizz-records-export.json"',
      });
      res.end(JSON.stringify(store, null, 2));
      return;
    }

    if (req.method === 'GET' && pathname === '/api/export.csv') {
      const store = readRecordsStore();
      const queryObj = Object.fromEntries(reqUrl.searchParams.entries());
      const filtered = filterStoreRecords(store.records, queryObj);
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="wizz-report.csv"',
      });
      res.end(buildRecordsCsv(filtered));
      return;
    }

    if ((req.method === 'GET' || req.method === 'POST') && pathname === '/api/export.xlsx') {
      try {
        const body = req.method === 'POST' ? await readJsonBody(req) : {};
        const store = readRecordsStore();
        const queryObj = req.method === 'POST' && body && body.filters && typeof body.filters === 'object'
          ? body.filters
          : Object.fromEntries(reqUrl.searchParams.entries());
        const filtered = filterStoreRecords(store.records, queryObj);
        const summary = summarizeStoreRecords(filtered);
        const chartImages = Array.isArray(body && body.chartImages) ? body.chartImages : [];
        const xlsxBuf = buildRecordsXlsxBuffer({ records: filtered, summary, chartImages, filters: queryObj });
        const dateStamp = new Date().toISOString().slice(0, 10);
        res.writeHead(200, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="wizz-report-${dateStamp}.xlsx"`,
          'Content-Length': String(xlsxBuf.length),
        });
        res.end(xlsxBuf);
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err && err.message ? err.message : 'Failed to build XLSX export' });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/presets') {
      const store = readRecordsStore();
      sendJson(res, 200, { ok: true, filePath: activeRecordsStorePath, presets: store.presets });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/presets') {
      try {
        const body = await readJsonBody(req);
        const store = readRecordsStore();
        const probe = normalizePresetPayload(body, null);
        const idx = store.presets.findIndex((p) => p.id === probe.id || p.name.toLowerCase() === probe.name.toLowerCase());
        const savedPreset = normalizePresetPayload(body, idx >= 0 ? store.presets[idx] : null);
        if (idx >= 0) store.presets[idx] = savedPreset;
        else store.presets.unshift(savedPreset);
        const nextStore = writeRecordsStore(store);
        sendJson(res, 200, { ok: true, preset: savedPreset, presets: nextStore.presets });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err && err.message ? err.message : 'Failed to save preset' });
      }
      return;
    }

    if (req.method === 'DELETE' && pathname === '/api/presets') {
      try {
        const id = String(reqUrl.searchParams.get('id') || '').trim();
        const store = readRecordsStore();
        store.presets = store.presets.filter((p) => p.id !== id);
        const nextStore = writeRecordsStore(store);
        sendJson(res, 200, { ok: true, presets: nextStore.presets });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err && err.message ? err.message : 'Failed to delete preset' });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/stock-queue') {
      const store = readRecordsStore();
      sendJson(res, 200, { ok: true, stockQueue: store.stockQueue });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/stock-queue') {
      try {
        const body = await readJsonBody(req);
        const store = readRecordsStore();
        store.stockQueue = Array.isArray(body.stockQueue) ? body.stockQueue : Array.isArray(body.items) ? body.items : [];
        const nextStore = writeRecordsStore(store);
        sendJson(res, 200, { ok: true, stockQueue: nextStore.stockQueue });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err && err.message ? err.message : 'Failed to save stock queue' });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/qr.svg') {
      const target = reqUrl.searchParams.get('url') || `http://localhost:${port}/sign`;
      try {
        const svg = renderQrSvg(target, 200);
        res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8' });
        res.end(svg);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err && err.message ? err.message : 'QR error' });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/qr.txt') {
      const target = reqUrl.searchParams.get('url') || `http://localhost:${port}/sign`;
      try {
        const txt = renderQrTerminal(target);
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(txt);
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('');
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/terminal') {
      const lanIps = getLanAddresses();
      const terminalLines = getTerminalLines(port, lanIps);
      sendJson(res, 200, {
        ok: true,
        port,
        preferredLanIp: lanIps[0] || null,
        lanIps,
        terminalLines,
        terminalOutput: terminalLines.join('\n'),
        terminalUpdatedAt,
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/terminal') {
      try {
        const body = await readJsonBody(req);
        const rawLines = Array.isArray(body.lines)
          ? body.lines.map((l) => String(l))
          : typeof body.output === 'string'
          ? body.output.split(/\r?\n/)
          : [];
        const cleaned = rawLines.map((l) => l.trim()).filter(Boolean);
        if (body.replace !== false) {
          customTerminalLines = cleaned;
        } else {
          customTerminalLines = Array.from(new Set([...customTerminalLines, ...cleaned]));
        }
        terminalUpdatedAt = new Date().toISOString();
        const terminalLines = getTerminalLines(port, getLanAddresses());
        const terminalOutput = terminalLines.join('\n');
        broadcast({ type: 'terminal:update', terminalLines, terminalOutput, terminalUpdatedAt });
        sendJson(res, 200, { ok: true, terminalLines, terminalOutput, terminalUpdatedAt });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/peers') {
      sendJson(res, 200, {
        ok: true,
        maxDevices: MAX_CONNECTED_DEVICES,
        clients: getPresenceCounts(),
        peers: getConnectedPeers(),
      });
      return;
    }

    if (req.method === 'GET' && (pathname === '/health' || pathname === '/api/health')) {
      const lanIps = getLanAddresses();
      const terminalLines = getTerminalLines(port, lanIps);
      sendJson(res, 200, {
        ok: true,
        service: 'wizz-localhost-sign-bridge',
        versionMarker: BRIDGE_VERSION_MARKER,
        port,
        preferredLanIp: lanIps[0] || null,
        lanIps,
        maxDevices: MAX_CONNECTED_DEVICES,
        clients: getPresenceCounts(),
        peers: getConnectedPeers(),
        terminalLines,
        terminalOutput: terminalLines.join('\n'),
        terminalUpdatedAt,
        ticketId: currentTicket ? currentTicket.ticketId : null,
        forwardedHost: req.headers['x-forwarded-host'] || null,
        forwardedProto: req.headers['x-forwarded-proto'] || null,
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/api/signature/state') {
      const role = reqUrl.searchParams.get('role');
      const cid = reqUrl.searchParams.get('cid');
      if (role === 'phone' && !canAcceptPhoneDevice(cid)) {
        sendJson(res, 429, {
          ok: false,
          code: 'DEVICE_LIMIT_REACHED',
          error: `Connection limit reached: maximum ${MAX_CONNECTED_DEVICES} signing devices allowed.`,
          maxDevices: MAX_CONNECTED_DEVICES,
          clients: getPresenceCounts(),
          peers: getConnectedPeers(),
        });
        return;
      }
      const isNew = recordHttpPeer(role, cid, req, {
        clientApp: reqUrl.searchParams.get('app') || undefined,
        page: reqUrl.searchParams.get('page') || undefined,
        device: reqUrl.searchParams.get('device') || undefined,
        activeSlot: reqUrl.searchParams.get('slot') || undefined,
        signerName: reqUrl.searchParams.get('name') || undefined,
      });
      const peers = getConnectedPeers();
      const clients = getPresenceCounts();
      if (isNew) {
        broadcast({ type: 'presence:update', clients, peers, maxDevices: MAX_CONNECTED_DEVICES });
      }
      const terminalLines = getTerminalLines(port, getLanAddresses());
      sendJson(res, 200, {
        ok: true,
        maxDevices: MAX_CONNECTED_DEVICES,
        ticket: currentTicket,
        disclaimerAcceptance,
        signatures: serializeSignatures(),
        lastRetrySlot,
        lastRetryAt,
        clients,
        peers,
        terminalLines,
        terminalOutput: terminalLines.join('\n'),
        terminalUpdatedAt,
      });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/signature/disconnect') {
      try {
        const body = await readJsonBody(req);
        const bodyCid = body.cid ? String(body.cid).trim() : '';
        const queryCid = reqUrl.searchParams.get('cid') ? String(reqUrl.searchParams.get('cid')).trim() : '';
        const cid = bodyCid || queryCid;
        const removed = cid ? disconnectPeerByCid(cid) : false;
        const peers = getConnectedPeers();
        const clients = getPresenceCounts();
        if (removed) {
          broadcast({ type: 'presence:update', clients, peers, maxDevices: MAX_CONNECTED_DEVICES });
        }
        sendJson(res, 200, { ok: true, maxDevices: MAX_CONNECTED_DEVICES, clients, peers });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/signature/ticket') {
      try {
        const body = await readJsonBody(req);
        applyTicketUpdate(body);
        const sigs = serializeSignatures();
        const peers = getConnectedPeers();
        const clients = getPresenceCounts();
        broadcast({ type: 'ticket:update', ticket: currentTicket, disclaimerAcceptance, signatures: sigs, lastRetrySlot, lastRetryAt, clients, peers, maxDevices: MAX_CONNECTED_DEVICES });
        sendJson(res, 200, { ok: true, maxDevices: MAX_CONNECTED_DEVICES, ticket: currentTicket, disclaimerAcceptance, signatures: sigs, lastRetrySlot, lastRetryAt, clients, peers });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/signature/disclaimer-accept') {
      try {
        const body = await readJsonBody(req);
        const rawCid = body.cid ? String(body.cid).trim() : '';
        const reqRole = body.role === 'desktop' ? 'desktop' : body.role === 'phone' ? 'phone' : null;
        const treatAsDesktop = reqRole === 'desktop' || (reqRole !== 'phone' && isKnownDesktopCid(rawCid));
        if (!treatAsDesktop && !canAcceptPhoneDevice(rawCid || null)) {
          sendJson(res, 429, {
            ok: false,
            code: 'DEVICE_LIMIT_REACHED',
            error: `Connection limit reached: maximum ${MAX_CONNECTED_DEVICES} signing devices allowed.`,
            maxDevices: MAX_CONNECTED_DEVICES,
            clients: getPresenceCounts(),
            peers: getConnectedPeers(),
          });
          return;
        }
        if (!treatAsDesktop && rawCid) {
          recordHttpPeer('phone', rawCid, req, {
            clientApp: '/sign',
            page: '/sign',
            activeSlot: 'customer',
            signerName: String(body.signerName || '').trim().slice(0, 120),
          });
        }
        const result = recordDisclaimerAcceptance({
          hash: body.hash || body.disclaimerHash,
          signerName: body.signerName,
          cid: rawCid,
        });
        if (!result.ok) {
          sendJson(res, result.status, {
            ok: false,
            code: result.code,
            error: result.error,
            ticket: currentTicket,
            disclaimerAcceptance,
            signatures: serializeSignatures(),
          });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          ticket: result.ticket,
          disclaimerAcceptance: result.disclaimerAcceptance,
          signatures: result.signatures,
          lastRetrySlot: result.lastRetrySlot,
          lastRetryAt: result.lastRetryAt,
          clients: result.clients,
          peers: result.peers,
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/signature/sign') {
      try {
        const body = await readJsonBody(req);
        const slot = String(body.slot || '');
        const dataUrl = String(body.dataUrl || '');
        if (!VALID_SLOTS.has(slot)) {
          sendJson(res, 400, { ok: false, error: 'Invalid signature slot' });
          return;
        }
        if (!dataUrl.startsWith('data:image/')) {
          sendJson(res, 400, { ok: false, error: 'Invalid signature image payload' });
          return;
        }
        const rawCid = body.cid ? String(body.cid).trim() : '';
        const reqRole = body.role === 'desktop' ? 'desktop' : body.role === 'phone' ? 'phone' : null;
        const treatAsDesktop = reqRole === 'desktop' || (reqRole !== 'phone' && isKnownDesktopCid(rawCid));
        if (!treatAsDesktop && !canAcceptPhoneDevice(rawCid || null)) {
          sendJson(res, 429, {
            ok: false,
            code: 'DEVICE_LIMIT_REACHED',
            error: `Connection limit reached: maximum ${MAX_CONNECTED_DEVICES} signing devices allowed.`,
            maxDevices: MAX_CONNECTED_DEVICES,
            clients: getPresenceCounts(),
            peers: getConnectedPeers(),
          });
          return;
        }
        if (slot === 'customer' && !isCustomerDisclaimerSatisfied()) {
          sendJson(res, 409, {
            ok: false,
            code: 'DISCLAIMER_REQUIRED',
            error: 'Customer must accept the selected ticket disclaimer(s) before signing.',
            ticket: currentTicket,
            disclaimerAcceptance,
            signatures: serializeSignatures(),
          });
          return;
        }
        if (!treatAsDesktop && rawCid) {
          recordHttpPeer('phone', rawCid, req, {
            clientApp: '/sign',
            page: '/sign',
            activeSlot: slot,
            signerName: String(body.signerName || '').trim().slice(0, 120),
          });
        }
        const entry = {
          slot,
          dataUrl,
          signerName: String(body.signerName || '').trim().slice(0, 120),
          signedAt: new Date().toISOString(),
        };
        signatures.set(slot, entry);
        if (lastRetrySlot === slot) {
          lastRetrySlot = null;
          lastRetryAt = null;
        }
        console.log(`[Signature Captured] Slot: ${slot}${entry.signerName ? ` (${entry.signerName})` : ''}`);
        const peers = getConnectedPeers();
        const clients = getPresenceCounts();
        broadcast({
          type: 'signature:update',
          slot,
          signature: entry,
          signatures: serializeSignatures(),
          disclaimerAcceptance,
          lastRetrySlot,
          lastRetryAt,
          clients,
          peers,
        });
        sendJson(res, 200, {
          ok: true,
          slot,
          signature: entry,
          signatures: serializeSignatures(),
          disclaimerAcceptance,
          lastRetrySlot,
          lastRetryAt,
          clients,
          peers,
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/signature/sign-batch') {
      try {
        const body = await readJsonBody(req);
        const items = Array.isArray(body.items) ? body.items.slice(0, 10) : [];
        if (items.length === 0) {
          sendJson(res, 400, { ok: false, error: 'No signatures provided' });
          return;
        }
        const rawCid = body.cid ? String(body.cid).trim() : '';
        const reqRole = body.role === 'desktop' ? 'desktop' : body.role === 'phone' ? 'phone' : null;
        const treatAsDesktop = reqRole === 'desktop' || (reqRole !== 'phone' && isKnownDesktopCid(rawCid));
        if (!treatAsDesktop && !canAcceptPhoneDevice(rawCid || null)) {
          sendJson(res, 429, {
            ok: false,
            code: 'DEVICE_LIMIT_REACHED',
            error: `Connection limit reached: maximum ${MAX_CONNECTED_DEVICES} signing devices allowed.`,
            maxDevices: MAX_CONNECTED_DEVICES,
            clients: getPresenceCounts(),
            peers: getConnectedPeers(),
          });
          return;
        }
        const parsedEntries = [];
        for (const rawItem of items) {
          const slot = String((rawItem && rawItem.slot) || '');
          const dataUrl = String((rawItem && rawItem.dataUrl) || '');
          if (!VALID_SLOTS.has(slot) || !dataUrl.startsWith('data:image/')) {
            sendJson(res, 400, { ok: false, error: 'Invalid signature slot or payload' });
            return;
          }
          parsedEntries.push({
            slot,
            dataUrl,
            signerName: String((rawItem && rawItem.signerName) || '').trim().slice(0, 120),
            signedAt: new Date().toISOString(),
          });
        }
        if (parsedEntries.some((it) => it.slot === 'customer') && !isCustomerDisclaimerSatisfied()) {
          sendJson(res, 409, {
            ok: false,
            code: 'DISCLAIMER_REQUIRED',
            error: 'Customer must accept the selected ticket disclaimer(s) before signing.',
            ticket: currentTicket,
            disclaimerAcceptance,
            signatures: serializeSignatures(),
          });
          return;
        }
        const updatedSlots = [];
        for (const entry of parsedEntries) {
          signatures.set(entry.slot, entry);
          if (lastRetrySlot === entry.slot) {
            lastRetrySlot = null;
            lastRetryAt = null;
          }
          updatedSlots.push(entry.slot);
        }
        if (!treatAsDesktop && rawCid && updatedSlots.length > 0) {
          recordHttpPeer('phone', rawCid, req, {
            clientApp: '/sign',
            page: '/sign',
            activeSlot: updatedSlots[updatedSlots.length - 1],
          });
        }
        console.log(`[Signatures Captured Batch] Slots: ${updatedSlots.join(', ')}`);
        const peers = getConnectedPeers();
        const clients = getPresenceCounts();
        broadcast({
          type: 'signature:update',
          slot: updatedSlots[updatedSlots.length - 1],
          signatures: serializeSignatures(),
          disclaimerAcceptance,
          lastRetrySlot,
          lastRetryAt,
          clients,
          peers,
        });
        sendJson(res, 200, {
          ok: true,
          slots: updatedSlots,
          signatures: serializeSignatures(),
          disclaimerAcceptance,
          lastRetrySlot,
          lastRetryAt,
          clients,
          peers,
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/signature/retry') {
      try {
        const body = await readJsonBody(req);
        const slot = String(body.slot || '');
        if (!VALID_SLOTS.has(slot)) {
          sendJson(res, 400, { ok: false, error: 'Invalid signature slot' });
          return;
        }
        signatures.delete(slot);
        lastRetrySlot = slot;
        lastRetryAt = new Date().toISOString();
        console.log(`[Signature Retry Requested] Slot: ${slot}`);
        const peers = getConnectedPeers();
        const clients = getPresenceCounts();
        broadcast({
          type: 'signature:retry',
          slot,
          lastRetrySlot,
          lastRetryAt,
          signatures: serializeSignatures(),
          disclaimerAcceptance,
          clients,
          peers,
        });
        sendJson(res, 200, {
          ok: true,
          slot,
          lastRetrySlot,
          lastRetryAt,
          signatures: serializeSignatures(),
          disclaimerAcceptance,
          clients,
          peers,
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/signature/clear') {
      try {
        const body = await readJsonBody(req);
        const slot = body.slot ? String(body.slot) : null;
        if (slot && VALID_SLOTS.has(slot)) {
          signatures.delete(slot);
          if (slot === 'customer') disclaimerAcceptance = null;
          if (lastRetrySlot === slot) {
            lastRetrySlot = null;
            lastRetryAt = null;
          }
          console.log(`[Signature Cleared] Slot: ${slot}`);
        } else {
          signatures.clear();
          disclaimerAcceptance = null;
          lastRetrySlot = null;
          lastRetryAt = null;
          console.log('[Signatures Cleared] All slots');
        }
        const peers = getConnectedPeers();
        const clients = getPresenceCounts();
        broadcast({
          type: 'signature:clear',
          slot,
          lastRetrySlot,
          lastRetryAt,
          signatures: serializeSignatures(),
          disclaimerAcceptance,
          clients,
          peers,
        });
        sendJson(res, 200, { ok: true, slot, lastRetrySlot, lastRetryAt, signatures: serializeSignatures(), disclaimerAcceptance, clients, peers });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err.message });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/email/status') {
      sendJson(res, 200, getPublicWizzmailStatus());
      return;
    }

    if (req.method === 'POST' && pathname === '/api/email/config') {
      if (!isAllowedEmailOrigin(req, port)) {
        sendJson(res, 403, { ok: false, error: 'Forbidden origin for signer config update' });
        return;
      }
      try {
        const body = await readJsonBody(req);
        if (body && body.action === 'clear') {
          const status = clearSignerWizzmailFile();
          console.log('[WizzMail Signer] Cleared saved ~/.wizzmail.json');
          sendJson(res, 200, status);
          return;
        }
        const status = await saveSignerWizzmailFile({
          user: body.user,
          host: body.host,
          port: body.port,
          pass: body.pass,
          webmailUrl: body.webmailUrl,
        });
        console.log(`[WizzMail Signer] Updated config for ${status.defaultUser || 'user'}`);
        sendJson(res, 200, status);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err && err.message ? err.message : 'Failed to save WizzMail config' });
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/email/send') {
      if (!isAllowedEmailOrigin(req, port)) {
        sendJson(res, 403, { ok: false, error: 'Forbidden origin for WizzMail send' });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const cfg = getResolvedWizzmailConfig();

        const host = String(body.smtpHost || cfg.host || DEFAULT_WIZZMAIL_HOST).trim();
        const portNum = Number(body.smtpPort || cfg.port || DEFAULT_WIZZMAIL_PORT);
        const from = String(body.from || cfg.user || '').trim();
        const user = String(body.smtpUser || from || cfg.user || '').trim();
        const pass = String(body.smtpPass || cfg.pass || '');
        const to = String(body.to || '').trim();
        const subject = String(body.subject || 'The Wizz Computers Ltd · Service Form Copy');
        const msgBody = String(body.body || '');

        await sendSmtpMail({
          host,
          port: portNum,
          user,
          pass,
          from,
          to,
          subject,
          body: msgBody,
          attachmentBase64: body.attachmentBase64,
          attachmentFilename: body.attachmentFilename,
        });
        console.log(`[WizzMail Sent] From: ${from} -> To: ${to}`);
        sendJson(res, 200, { ok: true, from, to });
      } catch (err) {
        const msg = err && err.message ? err.message : 'Failed to send via WizzMail';
        console.log(`[WizzMail Error] ${msg}`);
        sendJson(res, 400, { ok: false, error: msg });
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  });

  server.on('clientError', (_err, socket) => {
    if (socket && !socket.destroyed) {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    }
  });

  server.on('upgrade', (req, socket, head) => {
    const reqUrl = new URL(req.url || '/ws', `http://localhost:${port}`);
    const pathname = reqUrl.pathname.replace(/\/+$/, '') || '/';
    if (pathname !== '/ws') {
      socket.destroy();
      return;
    }
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }
    const accept = crypto
      .createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');

    socket.setNoDelay(true);
    socket.setKeepAlive(true, 15000);

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const role = reqUrl.searchParams.get('role') === 'phone' ? 'phone' : 'desktop';
    const cid = String(reqUrl.searchParams.get('cid') || '').trim() || ('ws-' + Math.random().toString(36).slice(2, 8));
    if (role === 'phone' && !canAcceptPhoneDevice(cid)) {
      sendWsJson(socket, {
        type: 'error:limit',
        code: 'DEVICE_LIMIT_REACHED',
        message: `Connection limit reached: maximum ${MAX_CONNECTED_DEVICES} signing devices allowed.`,
        maxDevices: MAX_CONNECTED_DEVICES,
        clients: getPresenceCounts(),
        peers: getConnectedPeers(),
      });
      closeWsWithReason(socket, 4002, 'Device limit reached');
      return;
    }
    const meta = {
      role,
      cid,
      clientApp: reqUrl.searchParams.get('app') || (role === 'phone' ? '/sign' : 'desktop'),
      page: reqUrl.searchParams.get('page') || (role === 'phone' ? '/sign' : '/'),
      device: parseDeviceLabel(req.headers['user-agent'], reqUrl.searchParams.get('device')),
      ip: extractClientIp(req),
      host: String(req.headers['x-forwarded-host'] || req.headers.host || '').trim(),
      activeSlot: reqUrl.searchParams.get('slot') || undefined,
      signerName: reqUrl.searchParams.get('name') || undefined,
      connectedAt: new Date().toISOString(),
      lastSeenAtMs: Date.now(),
      buf: head && head.length ? Buffer.from(head) : Buffer.alloc(0),
      fragChunks: [],
      fragActive: false,
    };
    wsClients.set(socket, meta);
    console.log(`[WS Connected] ${role} (${meta.device} · ${meta.ip}) (total: ${wsClients.size})`);

    const terminalLines = getTerminalLines(port, getLanAddresses());
    sendWsJson(socket, {
      type: 'state:sync',
      maxDevices: MAX_CONNECTED_DEVICES,
      ticket: currentTicket,
      disclaimerAcceptance,
      signatures: serializeSignatures(),
      lastRetrySlot,
      lastRetryAt,
      clients: getPresenceCounts(),
      peers: getConnectedPeers(),
      terminalLines,
      terminalOutput: terminalLines.join('\n'),
      terminalUpdatedAt,
    });
    broadcast({ type: 'presence:update', clients: getPresenceCounts(), peers: getConnectedPeers(), maxDevices: MAX_CONNECTED_DEVICES });

    if (meta.buf.length > 0) {
      processWsFrames(socket, meta);
    }

    socket.on('data', (chunk) => {
      meta.buf = Buffer.concat([meta.buf, chunk]);
      processWsFrames(socket, meta);
    });

    const cleanup = () => {
      if (wsClients.has(socket)) {
        wsClients.delete(socket);
        console.log(`[WS Disconnected] ${role} (${meta.device} · ${meta.ip}) (total: ${wsClients.size})`);
        broadcast({ type: 'presence:update', clients: getPresenceCounts(), peers: getConnectedPeers() });
      }
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  const keepaliveTimer = setInterval(() => {
    const pingFrame = encodeWsFrame(0x9, Buffer.from('hb'));
    for (const socket of wsClients.keys()) {
      if (!socket.destroyed && socket.writable) {
        socket.write(pingFrame);
      }
    }
  }, 25000);
  keepaliveTimer.unref();

  const onListening = () => {
    const lanIps = getLanAddresses();
    console.log('');
    console.log('==============================================================');
    console.log(`  The Wizz Computers · Localhost Signature Bridge on :${port}`);
    console.log('==============================================================');
    console.log(`  Browser QR Page  : http://127.0.0.1:${port}/qr`);
    console.log(`  Data Report Page : http://127.0.0.1:${port}/report`);
    console.log(`  Records JSON     : ${activeRecordsStorePath}`);
    console.log(`  Localhost Bridge : http://localhost:${port}`);
    console.log(`  Tunnel Upstream  : http://127.0.0.1:${port}`);
    console.log(`  WebSocket URL    : ws://localhost:${port}/ws`);
    if (lanIps.length > 0) {
      lanIps.forEach((ip) => {
        console.log(`  Phone Wi-Fi Sign : http://${ip}:${port}/sign`);
      });
    }
    console.log(`  Phone USB (ADB)  : adb reverse tcp:${port} tcp:${port}`);
    const wmCfg = getPublicWizzmailStatus();
    console.log(
      wmCfg.configured
        ? `  WizzMail Signer  : Ready (${wmCfg.defaultUser} via ${wmCfg.defaultHost}:${wmCfg.defaultPort})`
        : `  WizzMail Signer  : Not configured (configure on :${port}/qr or run --wizzmail)`
    );
    console.log('  (Auto-defaulted to :8787 · IPv4, IPv6 ::1, LAN Wi-Fi, WS & HTTP ready)');
    console.log('');
  };

  let triedIpv4Fallback = false;
  server.on('error', (err) => {
    if ((err.code === 'EAFNOSUPPORT' || err.code === 'EADDRNOTAVAIL') && !triedIpv4Fallback) {
      triedIpv4Fallback = true;
      server.listen(port, '0.0.0.0', onListening);
      return;
    }
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use. Close the other process or restart with another port.`);
      process.exit(1);
    }
    console.error('Server error:', err);
    process.exit(1);
  });

  server.listen(port, onListening);
}

main().catch((err) => {
  console.error('Fatal bridge error:', err);
  process.exit(1);
});

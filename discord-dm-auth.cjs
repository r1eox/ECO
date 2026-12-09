'use strict';

const { createPublicKey, randomInt, verify } = require('node:crypto');

const discord = 'https://discord.com/api/v10';
const lifetime = 120_000;

async function readBody(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('body_too_large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function discordDmAuth({ botToken, publicKey, request = fetch, token, clock = Date.now }) {
  const enabled = Boolean(botToken) && /^[a-f0-9]{64}$/i.test(publicKey || '');
  const key = enabled ? createPublicKey({
    key: Buffer.from('302a300506032b6570032100' + publicKey, 'hex'), format: 'der', type: 'spki',
  }) : null;
  const attempts = new Map();
  const throttles = new Map();
  const budget = [];

  function sweep(now) {
    for (const [id, attempt] of attempts) if (attempt.expires <= now) attempts.delete(id);
    for (const [id, expires] of throttles) if (expires <= now) throttles.delete(id);
    while (budget.length && budget[0] <= now) budget.shift();
  }

  async function start(req) {
    const { userId } = JSON.parse(await readBody(req, 1024));
    if (typeof userId !== 'string' || !/^[0-9]{17,20}$/.test(userId)) return [400, { error: 'user_id' }];
    const now = clock();
    sweep(now);
    const address = 'ip:' + req.socket.remoteAddress;
    const recipient = 'user:' + userId;
    if (throttles.has(address) || throttles.has(recipient) || budget.length >= 12) return [429, { error: 'retry' }];
    throttles.set(address, now + 10_000);
    throttles.set(recipient, now + 60_000);
    budget.push(now + 60_000);

    const id = token();
    const browser = token();
    const code = String(randomInt(100000, 1000000));
    const attempt = { userId, browser, status: 'pending', expires: now + lifetime };
    attempts.set(id, attempt);
    const post = (path, payload) => request(discord + path, {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bot ' + botToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    try {
      const dm = await post('/users/@me/channels', { recipient_id: userId });
      if (!dm.ok) throw new Error('dm_channel');
      const channel = await dm.json();
      if (!/^[0-9]+$/.test(channel.id || '')) throw new Error('dm_channel');
      const message = await post('/channels/' + channel.id + '/messages', {
        content: 'طلب دخول إلى بوابة Arab Pure ECO\nرمز المحاولة: **' + code + '**\nوافق فقط إذا بدأت الطلب وكان الرمز مطابقًا للبوابة. ينتهي الطلب خلال دقيقتين.',
        allowed_mentions: { parse: [] },
        components: [{ type: 1, components: [
          { type: 2, style: 3, label: 'موافقة', custom_id: 'ape:yes:' + id },
          { type: 2, style: 4, label: 'رفض', custom_id: 'ape:no:' + id },
        ] }],
      });
      if (!message.ok) throw new Error('dm_message');
      return [200, { id, code, browser }];
    } catch {
      attempts.delete(id);
      return [502, { error: 'dm_unavailable' }];
    }
  }

  function takeStatus(id, browser) {
    sweep(clock());
    const attempt = attempts.get(id);
    if (!attempt || attempt.browser !== browser) return { status: 'expired' };
    if (attempt.status !== 'pending') attempts.delete(id);
    return { status: attempt.status, profile: attempt.profile };
  }

  async function interaction(req) {
    const signature = req.headers['x-signature-ed25519'];
    const timestamp = req.headers['x-signature-timestamp'];
    if (!/^[a-f0-9]{128}$/i.test(signature || '') || !/^\d{10}$/.test(timestamp || '') ||
        Math.abs(clock() - Number(timestamp) * 1000) > 300_000) return [401, { error: 'signature' }];
    const body = await readBody(req, 65536);
    if (!verify(null, Buffer.concat([Buffer.from(timestamp), body]), key, Buffer.from(signature, 'hex'))) {
      return [401, { error: 'signature' }];
    }
    const event = JSON.parse(body);
    if (event.type === 1) return [200, { type: 1 }];
    const match = /^ape:(yes|no):([A-Za-z0-9_-]{43})$/.exec(event.data?.custom_id || '');
    if (event.type !== 3 || !match) return [400, { error: 'interaction' }];
    sweep(clock());
    const attempt = attempts.get(match[2]);
    const user = event.user;
    if (!attempt || attempt.status !== 'pending' || user?.id !== attempt.userId || event.guild_id) {
      return [200, { type: 4, data: { content: 'هذا الطلب غير متاح أو انتهت صلاحيته.', flags: 64 } }];
    }
    attempt.status = match[1] === 'yes' ? 'approved' : 'denied';
    if (attempt.status === 'approved') {
      attempt.profile = { id: user.id, name: user.global_name || user.username, roles: [] };
    }
    return [200, {
      type: 7,
      data: { content: attempt.status === 'approved' ? 'تمت الموافقة. ارجع إلى البوابة.' : 'تم رفض طلب الدخول.', components: [] },
    }];
  }

  return { enabled, start, takeStatus, interaction };
}

module.exports = { discordDmAuth };

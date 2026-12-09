'use strict';

const { createServer } = require('node:http');
const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { discordDmAuth } = require('./discord-dm-auth.cjs');

const discord = 'https://discord.com/api/v10';
const cookieName = 'ap_discord_session';
const mime = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', png: 'image/png',
  gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
const token = () => randomBytes(32).toString('base64url');
const same = (a, b) => typeof a === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));

function portalServer({ origin, clientId, clientSecret, guildId, botToken, publicKey, request = fetch, clock = Date.now }) {
  const configured = /^\d+$/.test(clientId || '') && (!guildId || /^\d+$/.test(guildId));
  const callback = origin + '/auth/discord/callback';
  const sessions = new Map();
  const secure = origin.startsWith('https:') ? '; Secure' : '';
  const cookie = (value, age, name = cookieName) => name + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + age + secure;
  const dm = discordDmAuth({ botToken, publicKey, request, token, clock });
  return createServer(async (req, res) => {
    const now = clock();
    for (const [id, session] of sessions) if (session.expires <= now) sessions.delete(id);
    const readCookie = name => (req.headers.cookie || '').split(/;\s*/).find(part => part.startsWith(name + '='))?.slice(name.length + 1);
    const id = readCookie(cookieName);
    const session = sessions.get(id);
    const path = new URL(req.url, origin).pathname;
    const redirect = location => res.writeHead(303, { Location: location }).end();
    const json = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (path.startsWith('/auth/') || path === '/api/profile') res.setHeader('Cache-Control', 'no-store');

    if (req.method === 'GET' && path === '/healthz') return json(200, { ok: true });
    if (req.method === 'GET' && path === '/api/profile') {
      return json(200, { configured: configured || dm.enabled, mode: dm.enabled ? 'dm' : 'oauth', profile: session?.profile ?? null });
    }
    if (req.method === 'POST' && path === '/auth/discord/interactions' && dm.enabled) {
      try {
        const [status, body] = await dm.interaction(req);
        return json(status, body);
      } catch {
        return json(400, { error: 'interaction' });
      }
    }
    if (req.method === 'POST' && path === '/auth/discord/dm' && dm.enabled) {
      if (req.headers.origin !== origin || !req.headers['content-type']?.startsWith('application/json')) return json(403, { error: 'origin' });
      try {
        const [status, { browser, ...body }] = await dm.start(req);
        if (browser) res.setHeader('Set-Cookie', cookie(browser, 120, 'ap_discord_pending'));
        return json(status, body);
      } catch {
        return json(400, { error: 'user_id' });
      }
    }
    if (req.method === 'GET' && path === '/auth/discord/dm/status' && dm.enabled) {
      const attempt = new URL(req.url, origin).searchParams.get('id');
      const { status, profile } = dm.takeStatus(attempt, readCookie('ap_discord_pending'));
      if (status === 'approved') {
        sessions.delete(id);
        const sid = token();
        sessions.set(sid, { profile, expires: now + 28_800_000 });
        res.setHeader('Set-Cookie', [cookie(sid, 28_800), cookie('', 0, 'ap_discord_pending')]);
      }
      return json(200, { status });
    }
    if (req.method === 'POST' && path === '/auth/logout') {
      if (req.headers.origin !== origin) return json(403, { error: 'origin' });
      sessions.delete(id);
      res.setHeader('Set-Cookie', cookie('', 0));
      return json(200, { ok: true });
    }
    if (req.method !== 'GET') return json(405, { error: 'method' });

    if (path === '/auth/discord') {
      if (dm.enabled) return redirect('/');
      if (!configured) return redirect('/?auth=unconfigured');
      const sid = token(), state = token(), verifier = token();
      sessions.delete(id);
      sessions.set(sid, { state, verifier, expires: now + 600_000 });
      res.setHeader('Set-Cookie', cookie(sid, 600));
      const params = new URLSearchParams({
        client_id: clientId, response_type: 'code', redirect_uri: callback,
        scope: guildId ? 'identify guilds.members.read' : 'identify', state, code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      });
      return redirect('https://discord.com/oauth2/authorize?' + params);
    }

    if (path === '/auth/discord/callback') {
      const params = new URL(req.url, origin).searchParams;
      if (!configured || !session?.state || !same(params.get('state'), session.state)) return redirect('/?auth=invalid');
      sessions.delete(id);
      res.setHeader('Set-Cookie', cookie('', 0));
      if (params.get('error') || !params.get('code')) return redirect('/?auth=cancelled');
      try {
        const response = await request(discord + '/oauth2/token', {
          method: 'POST', signal: AbortSignal.timeout(12_000),
          body: new URLSearchParams({
            grant_type: 'authorization_code', code: params.get('code'), redirect_uri: callback,
            client_id: clientId, code_verifier: session.verifier,
            ...(clientSecret ? { client_secret: clientSecret } : {}),
          }),
        });
        if (!response.ok) return redirect('/?auth=failed');
        const { access_token: access } = await response.json();
        if (!access) return redirect('/?auth=failed');
        const options = { headers: { Authorization: 'Bearer ' + access }, signal: AbortSignal.timeout(12_000) };
        const [user, member] = await Promise.all([
          request(discord + '/users/@me', options),
          guildId ? request(discord + '/users/@me/guilds/' + guildId + '/member', options) : null,
        ]);
        if (member?.status === 404) return redirect('/?auth=membership');
        if (!user.ok || (member && !member.ok)) return redirect('/?auth=failed');
        const identity = await user.json();
        const membership = member ? await member.json() : { roles: [] };
        if (!/^\d+$/.test(identity.id || '') || !Array.isArray(membership.roles)) return redirect('/?auth=failed');
        const sid = token();
        sessions.set(sid, { expires: clock() + 28_800_000, profile: {
          id: identity.id, name: membership.nick || identity.global_name || identity.username, roles: membership.roles,
        } });
        res.setHeader('Set-Cookie', cookie(sid, 28_800));
        return redirect('/');
      } catch {
        return redirect('/?auth=failed');
      }
    }

    const file = path === '/' ? 'index.html' : path.slice(1);
    const ext = file.split('.').pop();
    const publicAsset = /^assets\/(?:[\w-]+\/)*[\w.-]+$/.test(file) &&
      file.split('/').every(segment => !segment.startsWith('.'));
    if (!mime[ext] || (!publicAsset && file !== 'index.html' && file !== 'discord-profile.js')) {
      return json(404, { error: 'not_found' });
    }
    try {
      const content = await readFile(join(__dirname, file));
      return res.writeHead(200, { 'Content-Type': mime[ext] }).end(content);
    } catch {
      return json(404, { error: 'not_found' });
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || '4173');
  const origin = new URL(process.env.PORTAL_ORIGIN || process.env.RENDER_EXTERNAL_URL || 'http://127.0.0.1:' + port).origin;
  portalServer({
    origin, guildId: process.env.DISCORD_GUILD_ID,
    clientId: process.env.DISCORD_CLIENT_ID, clientSecret: process.env.DISCORD_CLIENT_SECRET,
    botToken: process.env.DISCORD_BOT_TOKEN, publicKey: process.env.DISCORD_PUBLIC_KEY,
  }).listen(port, process.env.PORTAL_HOST || '127.0.0.1', () => console.log(origin));
}

module.exports = { portalServer };

const assert = require('node:assert/strict');
const { generateKeyPairSync, sign } = require('node:crypto');
const { createServer } = require('node:http');
const { portalServer } = require('./discord-server.cjs');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function run() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const users = ['111111111111111111', '222222222222222222', '333333333333333333', '444444444444444444'];
  const messages = [];
  let now = Date.now();
  let service;
  const http = createServer((req, res) => service.emit('request', req, res));
  await new Promise((resolve, reject) => http.once('error', reject).listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + http.address().port;
  service = portalServer({
    origin,
    botToken: 'mock-bot-token',
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex'),
    clock: () => now,
    request: async (url, options) => {
      assert.equal(options.headers.Authorization, 'Bot mock-bot-token');
      const data = JSON.parse(options.body);
      if (url.endsWith('/users/@me/channels')) {
        if (data.recipient_id === users[3]) return Response.json({}, { status: 403 });
        return Response.json({ id: data.recipient_id });
      }
      assert.match(url, /\/channels\/[0-9]+\/messages$/);
      messages.push(data);
      return Response.json({ id: '555555555555555555' });
    },
  });
  let browser;
  try {
    browser = await chromium.launch(process.env.PLAYWRIGHT_BROWSER ?
      { executablePath: process.env.PLAYWRIGHT_BROWSER } : process.platform === 'win32' ? { channel: 'msedge' } : {});
    const context = await browser.newContext();
    const otherContext = await browser.newContext();
    await context.route(/^https:\/\/fonts\.(?:googleapis|gstatic)\.com\//, route => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const panel = page.locator('#discord-profile');
    const button = panel.getByRole('button', { name: 'أرسل طلب الدخول' });
    const status = panel.getByRole('status');
    const result = text => status.getByText(text).waitFor({ state: 'visible' });
    const profile = async context => (await (await context.request.get(origin + '/api/profile')).json()).profile;

    async function signedEvent(event) {
      const timestamp = String(Math.floor(now / 1000));
      const body = JSON.stringify(event);
      const signature = sign(null, Buffer.from(timestamp + body), privateKey).toString('hex');
      return context.request.post(origin + '/auth/discord/interactions', {
        data: body, headers: { 'x-signature-ed25519': signature, 'x-signature-timestamp': timestamp },
      });
    }
    const decide = (userId, customId) => signedEvent({
      type: 3, user: { id: userId, username: 'عضو تجريبي' }, data: { custom_id: customId },
    });
    async function start(userId) {
      await panel.getByRole('textbox').fill(userId);
      const response = page.waitForResponse(res => res.url() === origin + '/auth/discord/dm');
      await button.click();
      return await response;
    }

    await page.goto(origin);
    await button.waitFor();
    assert.deepEqual(await (await signedEvent({ type: 1 })).json(), { type: 1 });
    assert.equal((await context.request.post(origin + '/auth/discord/interactions', { data: {} })).status(), 401);
    await panel.getByRole('textbox').fill('abc');
    await button.click();
    assert.equal(messages.length, 0);

    const first = await (await start(users[0])).json();
    await result('طابق الرمز ' + first.code);
    assert.equal(first.browser, undefined);
    const [yes, no] = messages[0].components[0].components;
    assert.equal(yes.label, 'موافقة');
    assert.equal(no.label, 'رفض');
    assert.ok(messages[0].content.includes(first.code));
    const other = await otherContext.request.get(origin + '/auth/discord/dm/status?id=' + first.id);
    assert.equal((await other.json()).status, 'expired');
    assert.equal((await (await decide(users[1], yes.custom_id)).json()).type, 4);
    assert.equal((await (await decide(users[0], yes.custom_id)).json()).type, 7);
    await panel.getByText('عضو تجريبي').waitFor();
    assert.equal((await profile(context)).id, users[0]);
    assert.equal(await profile(otherContext), null);
    assert.equal((await (await decide(users[0], yes.custom_id)).json()).type, 4);
    await panel.getByRole('button', { name: 'تسجيل الخروج' }).click();
    await button.waitFor();
    assert.equal(await profile(context), null);
    console.log('PASS DM approval, signed callback, isolated browser session, replay prevention and logout');

    const limited = await start(users[1]);
    assert.equal(limited.status(), 429);
    await result('انتظر قليلًا');
    now += 11_000;
    await start(users[1]);
    await decide(users[1], messages[1].components[0].components[1].custom_id);
    await result('تم رفض طلب الدخول');
    assert.equal(await profile(context), null);

    now += 11_000;
    await start(users[2]);
    now += 121_000;
    await result('انتهت صلاحية طلب الدخول');
    assert.equal((await (await decide(users[2], messages[2].components[0].components[0].custom_id)).json()).type, 4);
    assert.equal(await profile(context), null);

    assert.equal((await start(users[3])).status(), 502);
    await result('تعذّر إرسال الرسالة');
    assert.equal(await profile(context), null);
    console.log('PASS invalid ID, rate limit, rejection, expiry and blocked DMs');
  } finally {
    await browser?.close();
    await new Promise(resolve => http.close(resolve));
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });

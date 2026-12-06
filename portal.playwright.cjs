const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/assets/arabpure.gif': ['assets/arabpure.gif', 'image/gif'],
  '/assets/prosecution.webp': ['assets/prosecution.webp', 'image/webp'],
  '/assets/prosecution-hero.webp': ['assets/prosecution-hero.webp', 'image/webp'],
  '/assets/presentations/trainee-lawyer-uniform-vehicles.pptx': [
    'assets/presentations/trainee-lawyer-uniform-vehicles.pptx',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ],
  '/assets/presentations/trainee-uniform.webp': ['assets/presentations/trainee-uniform.webp', 'image/webp'],
  '/assets/presentations/ford-victoria.webp': ['assets/presentations/ford-victoria.webp', 'image/webp'],
  '/assets/presentations/caprice.webp': ['assets/presentations/caprice.webp', 'image/webp'],
  '/reference.svg': ['assets/court.svg', 'image/svg+xml'],
};
const server = http.createServer(async (req, res) => {
  const asset = assets[req.url];
  if (!asset) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': asset[1] }).end(await fs.readFile(path.join(__dirname, asset[0])));
});

async function run() {
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch(process.env.PLAYWRIGHT_BROWSER ?
    { executablePath: process.env.PLAYWRIGHT_BROWSER } : process.platform === 'win32' ? { channel: 'msedge' } : {});
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
    const click = (name, scope) => button(name, scope).click();
    const nav = page.getByRole('navigation');
    const go = name => nav.getByRole('button', { name }).click();
    const dialog = page.getByRole('dialog');
    const visible = async locator => { await locator.waitFor({ state: 'visible' }); };
    const count = async (locator, expected) => assert.equal(await locator.count(), expected);
    const message = value => visible(page.getByRole('status').getByText(value, { exact: true }));
    const text = value => visible(page.getByText(value, { exact: true }).first());
    const fill = (id, value) => page.locator('#' + id).fill(value);
    const passed = name => console.log('PASS ' + name);
    await page.goto(base);
    const hero = page.locator('.hero');
    const heroImage = await hero.evaluate(async element => {
      const url = getComputedStyle(element).backgroundImage.match(/url\("([^"]+)"\)/)?.[1];
      const image = new Image();
      image.src = url;
      await image.decode();
      return image.naturalWidth;
    });
    assert.ok(heroImage >= 1200);
    assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
    assert.deepEqual(await page.locator('img').evaluateAll(images => images.map(img => img.complete && img.naturalWidth > 0)), [true, true]);
    await count(nav.getByRole('button'), 10);
    await click('الانتقال إلى الأكاديمية');
    await visible(page.getByRole('heading', { name: 'الأكاديمية والاختبارات' }));
    for (const shortcut of ['شروط الترقيات', 'نسخ إعلانات المدينة', 'المكتبة']) {
      await go('الرئيسية');
      await click(shortcut, page.locator('main'));
      await count(nav.locator('[aria-current="page"]'), 1);
    }
    passed('home, logos and quick links');

    await page.evaluate(() => {
      const database = JSON.parse(localStorage.getItem('pp-db'));
      Object.assign(database.duties, { 2: 'مهام النائب السابقة', 8: 'مهام التكليف السابقة', 9: 'مهام الاستئناف السابقة' });
      localStorage.setItem('pp-db', JSON.stringify(database));
    });
    await page.reload();
    await go('الهيكل والرتب');
    const ranks = page.locator('#view .card');
    await count(ranks, 11);
    await visible(page.getByRole('heading', { name: 'قاضي استئناف LAW-7 إلى LAW-15', exact: true }));
    assert.equal(await page.locator('#d2').inputValue(), 'مهام النائب السابقة');
    assert.equal(await page.locator('#d8').inputValue(), 'مهام التكليف السابقة');
    assert.equal(await page.locator('#d9').inputValue(), 'مهام الاستئناف السابقة');
    const assignment = ranks.filter({ has: page.getByRole('heading', { name: /^قاضي استئناف/ }) })
      .locator('.rank-assignment');
    await visible(assignment.getByRole('heading', { name: /مسؤول في النيابة العامة/ }));
    await assignment.locator('textarea').fill('مهام التكليف المحدثة');
    await click('حفظ المهام', assignment);
    for (const [index, rank] of (await ranks.all()).entries()) {
      await rank.locator(':scope > textarea').fill('مهام ' + index);
      await rank.locator(':scope > button').click();
    }
    await go('شروط الترقيات');
    const promotions = page.locator('#view .card');
    await count(promotions, 4);
    assert.deepEqual(await promotions.locator('.promotion-icon').allTextContents(),
      ['💼', '💼', '💼', '🔍', '🔍', '𓍝', '𓍝', '𓍝']);
    for (const card of await promotions.all()) {
      for (const checkbox of await card.getByRole('checkbox').all()) await checkbox.check();
      const progress = card.locator('progress');
      assert.equal(await progress.getAttribute('value'), await progress.getAttribute('max'));
      const total = Number(await progress.getAttribute('max'));
      assert.equal(await card.locator('.promotion-count').innerText(), total + ' من ' + total + ' مكتملة');
      await card.getByRole('checkbox').first().uncheck();
    }
    await page.reload();
    await go('الهيكل والرتب');
    assert.equal(await ranks.last().locator('textarea').inputValue(), 'مهام ' + ((await ranks.count()) - 1));
    assert.equal(await assignment.locator('textarea').inputValue(), 'مهام التكليف المحدثة');
    await go('شروط الترقيات');
    assert.equal(await promotions.first().getByRole('checkbox').first().isChecked(), false);
    assert.equal(await promotions.first().getByRole('checkbox').last().isChecked(), true);
    passed('ranks and every promotion checkbox with reload');

    await go('إعلانات المدينة');
    const ads = page.locator('#view .card');
    await fill('identity2', '1202');
    await fill('identity3', '1303');
    assert.match(await ads.nth(2).locator('pre').innerText(), /\(1202\)/);
    for (const ad of await ads.all()) {
      await click('نسخ الإعلان', ad);
      await message('تم النسخ');
      const clipboard = await page.evaluate(() => navigator.clipboard.readText());
      assert.equal(clipboard.replaceAll('\r\n', '\n'), await ad.locator('pre').innerText());
    }
    await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('denied')); });
    await click('نسخ الإعلان', ads.nth(3));
    assert.match(await dialog.getByRole('textbox').inputValue(), /\(1303\)/);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    passed('all five ad copies, live identities and clipboard fallback');

    await go('المكتبة');
    const libraryRank = page.locator('#library-rank');
    await libraryRank.selectOption('محامي تحت التدريب');
    const librarySlide = page.locator('.library-slide');
    await visible(librarySlide.getByRole('heading', { name: 'اللبس الرسمي والمركبات' }));
    const checkSlideImages = () => librarySlide.locator('img').evaluateAll(images =>
      Promise.all(images.map(image => image.decode())));
    await checkSlideImages();
    await click('الشريحة التالية');
    await text('44162738');
    await checkSlideImages();
    await click('الشريحة التالية');
    await visible(librarySlide.getByText('فورد فكتوريا', { exact: true }));
    await visible(librarySlide.getByText('كابرس', { exact: true }));
    await checkSlideImages();
    await click('الشريحة السابقة');
    await text('44162738');
    const presentationDownload = page.waitForEvent('download');
    await page.getByRole('link', { name: 'تنزيل عرض PowerPoint' }).click();
    const presentation = await presentationDownload;
    assert.equal(presentation.suggestedFilename(), 'trainee-lawyer-uniform-vehicles.pptx');
    assert.equal((await fs.readFile(await presentation.path())).subarray(0, 2).toString(), 'PK');
    await libraryRank.selectOption('قاضي');
    await text('لا توجد عروض لهذه الرتبة حاليًا.');
    await fill('docname', 'مرجع تجريبي');
    await fill('docurl', 'https://');
    await click('إضافة');
    await message('أدخل الاسم ورابط HTTP صالح');
    await fill('docurl', base + '/reference.svg');
    await click('إضافة');
    const popupPromise = page.waitForEvent('popup');
    await page.getByRole('link', { name: 'فتح المرجع' }).click();
    const popup = await popupPromise;
    await popup.waitForURL(base + '/reference.svg');
    await popup.close();
    await go('شؤون الأعضاء');
    const rankOptions = await page.locator('#rank option').allTextContents();
    assert.equal(rankOptions.length, 11);
    for (const label of ['القائد العام للشؤون الحكومية', 'وكيل الشؤون الحكومية', 'مسؤول في النيابة العامة']) {
      assert.ok(!rankOptions.includes(label));
    }
    assert.ok(rankOptions.includes('قاضي استئناف'));
    await click('حفظ العضو');
    await message('أدخل اسم الشخصية والرمز الوظيفي');
    await fill('member', 'عضو الاختبار');
    await fill('law', 'LAW-1');
    await page.locator('#rank').selectOption({ index: 1 });
    await click('حفظ العضو');
    await text('عضو الاختبار');
    await go('شؤون التجنيد');
    await click('تسجيل الطلب');
    await message('أدخل اسم الشخصية وهوية الشخصية');
    await fill('appname', 'متقدم الاختبار');
    await fill('appid', '0023');
    await click('تسجيل الطلب');
    for (const status of ['مقابلة', 'اختبار', 'مرفوض', 'مقبول']) {
      await page.getByLabel('حالة الطلب').selectOption(status);
    }
    await page.reload();
    await go('المكتبة');
    await text('مرجع تجريبي');
    await go('شؤون الأعضاء');
    await text('عضو الاختبار');
    await go('شؤون التجنيد');
    assert.equal(await page.getByLabel('حالة الطلب').inputValue(), 'مقبول');
    passed('library, member and recruitment workflows with reload');

    await go('النماذج القضائية');
    const template = page.locator('#judicial-type');
    const formField = name => page.locator('#judicial-form [name="' + name + '"]');
    const preview = page.locator('#judicial-preview');
    await click('نسخ نص Discord');
    assert.equal(await page.locator('#judicial-form').evaluate(form => form.checkValidity()), false);
    for (const [name, value] of Object.entries({
      caseNumber: '325', summonedIdentity: '116109', summonedDiscord: '93840697363070982',
      hearingDate: '2026-12-03', hearingTime: '17:00',
      signatureNumber: '0', role: '1133403893682942084 + 1265531273276031067',
    })) await formField(name).fill(value);
    assert.equal(await formField('hearingDate').getAttribute('type'), 'date');
    assert.equal(await formField('hearingTime').getAttribute('type'), 'time');
    await formField('claimantType').selectOption('prosecution');
    assert.equal(await formField('claimant').isVisible(), false);
    await formField('signaturePrefix').selectOption('X-');
    await click('إضافة توقيع');
    await formField('signatureNumber').nth(1).fill('8');
    await formField('signaturePrefix').nth(1).selectOption('LAW-');
    await formField('notifyProsecution').check();
    await click('إضافة مستدعى');
    await formField('summonedIdentity').nth(1).fill('204020');
    await formField('summonedDiscord').nth(1).fill('123456789');
    await click('إضافة مستدعى');
    await formField('summonedIdentity').nth(2).fill('55555');
    await click('إزالة المستدعى 3');
    const summons = await preview.inputValue();
    for (const fragment of ['```ansi', '\x1b[2;33m', '(325)', 'المرفوعة من <@&1404848929996017815>',
      '<@93840697363070982>', 'https://discord.com/channels/746578427599126529/1404849584152252588',
      'مربع 8020', '03/12/2026', '17:00', 'استدعاء صادر من المحكمة العليا', '116109 + 204020', '<@123456789>',
      '||**X-0**||\n||**LAW-8**||', '|| <@&1404848929996017815> + <@&1133403893682942084> + <@&1265531273276031067> ||']) assert.ok(summons.includes(fragment), fragment);
    assert.ok(!summons.includes('55555'));
    await click('نسخ نص Discord');
    await message('تم نسخ نص Discord');
    assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replaceAll('\r\n', '\n'), summons);
    await template.selectOption('prosecution');
    await formField('facts').fill('واقعة تجريبية');
    await formField('evidence').fill('مرفق تجريبي');
    await formField('requests').fill('طلب تجريبي');
    assert.match(await preview.inputValue(), /واقعة تجريبية[\s\S]*مرفق تجريبي[\s\S]*طلب تجريبي/);
    assert.ok(!(await template.locator('option').allTextContents()).includes('نموذج عام'));
    await template.selectOption('session');
    assert.equal(await formField('claimantType').inputValue(), 'prosecution');
    for (const [name, value] of Object.entries({
      sessionDate: '2026-11-29', courtNumber: '321', judge: '1380364883157323867',
      defendants: '1077322058100375673\n1486900749559533578',
      ruling: 'حكمت المحكمة حضوريا\nالسبب: 24-3',
    })) await formField(name).fill(value);
    await formField('signatureNumber').fill('123');
    const sessionMessage = await preview.inputValue();
    for (const fragment of ['```fix', '```diff', '```ini', '29 / 11 / 2026', '321', '<@&1404848929996017815>',
      '<@1380364883157323867>', '<@1077322058100375673>\n<@1486900749559533578>',
      '- حكمت المحكمة حضوريا\n- السبب: 24-3', '**123**', '<@&1133403746651615243>']) {
      assert.ok(sessionMessage.includes(fragment), fragment);
    }
    await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('denied')); });
    await click('نسخ نص Discord');
    await message('تم تحديد النص للنسخ اليدوي');
    assert.equal(await preview.evaluate(field => field.selectionEnd - field.selectionStart), (await preview.inputValue()).length);
    await template.selectOption('summons');
    assert.equal(await preview.inputValue(), summons);
    passed('judicial templates, live preview, Discord clipboard and fallback');

    const openResults = async () => {
      await go('الأكاديمية والاختبارات');
      await click('سجل النتائج');
    };
    await openResults();
    await text('لا توجد نتائج مسجلة بعد');
    await go('الأكاديمية والاختبارات');
    await button('بدء الاختبار').first().click();
    await click('رجوع');
    await button('بدء الاختبار').first().click();
    await click('ابدأ الآن');
    await message('أدخل اسم الشخصية');
    await fill('examName', 'متدرب ناجح');
    await click('ابدأ الآن');
    assert.equal(await button('السابق').isDisabled(), true);
    await go('النماذج القضائية');
    await message('سلّم الاختبار قبل الانتقال');
    for (const index of [1, 0, 2, 1]) {
      await page.getByRole('radio').nth(index).check();
      await click('التالي');
    }
    await page.getByRole('textbox', { name: 'إجابة السؤال' }).fill('  دورة   المحقق ');
    assert.equal(await button('التالي').isDisabled(), true);
    await click('السابق');
    assert.equal(await page.getByRole('radio').nth(1).isChecked(), true);
    await click('5', page.locator('#numbers'));
    assert.match(await page.getByRole('textbox', { name: 'إجابة السؤال' }).inputValue(), /المحقق/);
    await click('تسليم الاختبار');
    await click('إغلاق', dialog);
    await click('تسليم الاختبار');
    await click('تأكيد التسليم', dialog);
    await text('100%');
    await click('سجل النتائج');
    await click('عرض النتيجة');
    await visible(dialog.getByText('صحيح').first());
    await click('إغلاق', dialog);
    await click('التفاصيل');
    await page.keyboard.press('Escape');
    await page.getByRole('textbox', { name: 'بحث بالاسم أو الدورة' }).fill('  متدرب ناجح ');
    await count(page.locator('tbody tr:visible'), 1);
    await page.getByRole('textbox', { name: 'بحث بالاسم أو الدورة' }).fill('التفاصيل');
    await text('لا توجد نتائج مطابقة');
    const downloadPromise = page.waitForEvent('download');
    await click('تصدير CSV');
    const download = await downloadPromise;
    assert.equal(download.suggestedFilename(), 'results.csv');
    assert.match(await fs.readFile(await download.path(), 'utf8'), /"متدرب ناجح","دورة محقق","100","مجتاز"/);
    passed('investigator examination, navigation, grading, search and CSV');

    const openAdmin = async name => {
      await go('إدارة الاختبارات');
      await click(name, page.locator('.admin-tabs'));
    };
    await openAdmin('دورة قاضي');
    await fill('pass1', '');
    await click('حفظ الإعدادات');
    await message('أدخل درجة اجتياز بين 0 و100 ومدة صحيحة بالدقائق');
    await fill('pass1', '75');
    await fill('min1', '1');
    await click('حفظ الإعدادات');
    await message('تم الحفظ');
    for (const type of ['choice', 'boolean', 'fixed', 'essay']) {
      await click('+ إضافة سؤال');
      await click('حفظ السؤال', dialog);
      await message('أدخل السؤال');
      await fill('questionText', 'سؤال ' + type);
      await page.locator('#questionType').selectOption(type);
      if (type === 'choice') await fill('options', 'خيار صحيح\nخيار آخر');
      if (type === 'fixed') await fill('accepted', 'اختبار نصي');
      if (type === 'boolean') await page.locator('#correctOption').selectOption('2');
      await click('حفظ السؤال', dialog);
      await message('تم حفظ السؤال');
      const row = page.locator('.card .line').filter({ hasText: 'سؤال ' + type });
      await click('تعديل', row);
      assert.equal(await page.locator('#questionType').inputValue(), type);
      await fill('questionText', 'سؤال ' + type + ' معدل');
      await click('حفظ السؤال', dialog);
      if (type === 'choice') {
        await click('حذف', row);
        await click('إغلاق', dialog);
        await visible(row);
        await click('حذف', row);
        await click('تأكيد الحذف', dialog);
        await row.waitFor({ state: 'detached' });
      }
    }
    await page.reload();
    await openAdmin('دورة قاضي');
    assert.equal(await page.locator('#pass1').inputValue(), '75');
    assert.equal(await page.locator('#min1').inputValue(), '1');
    await go('الأكاديمية والاختبارات');
    await button('بدء الاختبار').nth(1).click();
    await fill('examName', 'متدرب مقالي');
    await click('ابدأ الآن');
    await click('6', page.locator('#numbers'));
    await page.getByRole('radio', { name: 'خطأ', exact: true }).check();
    await click('التالي');
    await page.getByRole('textbox', { name: 'إجابة السؤال' }).fill('اختبار نصي');
    await click('التالي');
    await page.getByRole('textbox', { name: 'إجابة السؤال' }).fill('إجابة مقالية');
    await click('تسليم الاختبار');
    await visible(dialog.getByText(/5 أسئلة بلا إجابة/));
    await click('تأكيد التسليم', dialog);
    await text('قيد المراجعة');
    await click('سجل النتائج');
    await click('مراجعة واعتماد');
    await click('اعتماد النتيجة', dialog);
    await message('أدخل درجات صحيحة لجميع الأسئلة');
    await fill('mark7', '0.5');
    await click('اعتماد النتيجة', dialog);
    await text('31%');
    await text('غير مجتاز');
    await button('التفاصيل').last().click();
    await visible(dialog.getByText('0.5 / 1'));
    await count(dialog.getByRole('spinbutton'), 0);
    await click('إغلاق', dialog);
    passed('admin settings, four question types, editing, deletion and manual review');

    await openAdmin('اختبار شؤون التجنيد');
    await fill('min2', '1');
    await click('حفظ الإعدادات');
    await page.clock.install();
    await go('الأكاديمية والاختبارات');
    await button('بدء الاختبار').nth(2).click();
    await fill('examName', 'متدرب المؤقت');
    await click('ابدأ الآن');
    await click('تسليم الاختبار');
    await page.clock.fastForward(61_000);
    await text('0%');
    await click('الأكاديمية', page.locator('#view'));
    await openResults();
    await text('متدرب المؤقت');
    await count(page.locator('tbody tr'), 3);
    passed('recruitment examination auto-submit and single result');

    await page.setViewportSize({ width: 320, height: 700 });
    for (const tab of await nav.getByRole('button').all()) {
      await tab.click();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
    await go('الأكاديمية والاختبارات');
    await button('بدء الاختبار').first().click();
    await fill('examName', 'اختبار الجوال');
    await click('ابدأ الآن');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await click('تسليم الاختبار');
    await visible(dialog);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    passed('all ten views and exam dialog at 320px, no JavaScript errors');

    await page.evaluate(() => {
      const database = JSON.parse(localStorage.getItem('pp-db'));
      database.results.push({
        name: 'عضو سابق', course: 'دورة محقق', score: 80, pass: 80,
        status: 'بانتظار الاعتماد', detail: ['نتيجة من الإصدار السابق'],
      });
      database.courses[0].questions = [];
      localStorage.setItem('pp-db', JSON.stringify(database));
    });
    await page.reload();
    await go('الأكاديمية والاختبارات');
    assert.equal(await button('بانتظار إضافة الأسئلة').isDisabled(), true);
    await count(button('بدء الاختبار'), 2);
    await openResults();
    await click('مراجعة واعتماد');
    await visible(dialog.getByText('نتيجة من الإصدار السابق', { exact: true }));
    await click('اعتماد النتيجة', dialog);
    const legacyResult = page.getByRole('row').filter({ hasText: 'عضو سابق' });
    assert.equal(await legacyResult.getByText('مجتاز', { exact: true }).isVisible(), true);
    assert.deepEqual(errors, []);
    passed('empty course and approval of legacy result');
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => server.close());

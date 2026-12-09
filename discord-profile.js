'use strict';

function dmLoginForm() {
  const form = document.createElement('form');
  form.innerHTML = '<label>معرّف Discord<input name="userId" dir="ltr" inputmode="numeric" pattern="[0-9]{17,20}" required placeholder="الصق User ID"></label><button type="submit">أرسل طلب الدخول</button><p role="status"></p>';
  const status = form.querySelector('[role=status]');
  const button = form.querySelector('button');
  form.onsubmit = async event => {
    event.preventDefault();
    button.disabled = true;
    status.textContent = 'جاري إرسال الطلب…';
    try {
      const response = await fetch('/auth/discord/dm', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: form.elements.userId.value }),
      });
      if (!response.ok) {
        status.textContent = response.status === 429 ? 'انتظر قليلًا قبل إرسال طلب آخر.' :
          'تعذّر إرسال الرسالة. تأكد من المعرّف وإمكانية استقبال رسائل البوت.';
        return;
      }
      const { id, code } = await response.json();
      status.textContent = 'طابق الرمز ' + code + ' مع رسالة الخاص، ثم اختر موافقة أو رفض.';
      const until = Date.now() + 120_000;
      while (form.isConnected && Date.now() < until) {
        await new Promise(resolve => setTimeout(resolve, 1800));
        const result = await fetch('/auth/discord/dm/status?id=' + encodeURIComponent(id), { cache: 'no-store' });
        if (!result.ok) throw new Error();
        const { status: decision } = await result.json();
        if (decision === 'pending') continue;
        if (decision === 'approved') return await showDiscordProfile();
        status.textContent = decision === 'denied' ? 'تم رفض طلب الدخول.' : 'انتهت صلاحية طلب الدخول.';
        return;
      }
      status.textContent = 'انتهت صلاحية طلب الدخول.';
    } catch {
      status.textContent = 'تعذّر الاتصال بالبوابة. جرّب مرة أخرى.';
    } finally {
      button.disabled = false;
    }
  };
  return form;
}

async function showDiscordProfile() {
  const panel = document.getElementById('discord-profile');
  if (location.protocol === 'file:') return;
  const messages = {
    unconfigured: 'إعداد تطبيق Discord غير مكتمل.',
    invalid: 'انتهت محاولة تسجيل الدخول. جرّب مرة أخرى.',
    cancelled: 'تم إلغاء تسجيل الدخول.',
    membership: 'هذا الحساب غير موجود في سيرفر القطاع.',
    failed: 'تعذّر تسجيل الدخول عبر Discord. جرّب مرة أخرى.',
  };
  const error = new URLSearchParams(location.search).get('auth');
  try {
    const response = await fetch('/api/profile', { cache: 'no-store' });
    if (!response.ok) return;
    const { configured, profile, mode } = await response.json();
    if (!configured && !error) return;
    panel.hidden = false;
    panel.replaceChildren();
    if (error && Object.hasOwn(messages, error)) {
      const status = document.createElement('p');
      status.setAttribute('role', 'status');
      status.textContent = messages[error];
      panel.append(status);
      history.replaceState(null, '', location.pathname);
    }
    if (profile) {
      const name = document.createElement('strong');
      name.textContent = profile.name;
      const logout = document.createElement('button');
      logout.type = 'button';
      logout.className = 'secondary';
      logout.textContent = 'تسجيل الخروج';
      logout.onclick = async () => {
        try {
          const result = await fetch('/auth/logout', { method: 'POST' });
          if (!result.ok) throw new Error();
          await showDiscordProfile();
        } catch {
          toast('تعذّر تسجيل الخروج. جرّب مرة أخرى.');
        }
      };
      panel.append(name, logout);
    } else if (configured && mode === 'dm') {
      panel.append(dmLoginForm());
    } else if (configured) {
      const login = document.createElement('a');
      login.href = '/auth/discord';
      login.textContent = 'الدخول عبر Discord';
      panel.append(login);
    }
  } catch {
    // The portal also runs from a static host without the Discord backend.
  }
}

showDiscordProfile();

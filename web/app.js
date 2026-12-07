(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const API = '/api/v1';
  const state = { user: null, usage: null, billing: false, analysis: null, job: null, poll: null, mode: 'login' };

  const STAGE = {
    queued: 'Na fila',
    downloading: 'Baixando o vídeo',
    processing: 'Preparando o arquivo',
    finalizing: 'Finalizando',
  };

  /* ---------- utilidades ---------- */
  async function api(path, { method = 'GET', body } = {}) {
    let res;
    try {
      res = await fetch(API + path, {
        method,
        credentials: 'same-origin',
        headers: body ? { 'content-type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw { code: 'NETWORK', message: 'Não foi possível falar com o servidor. Confira sua conexão e tente de novo.' };
    }
    let data = null;
    try { data = await res.json(); } catch { /* resposta sem corpo */ }
    if (!res.ok) {
      const e = (data && data.error) || { code: 'INTERNAL', message: 'Algo deu errado do nosso lado. Tente novamente em instantes.' };
      if (res.status === 401 && e.code === 'AUTH_REQUIRED') { state.user = null; render(); }
      throw e;
    }
    return data;
  }

  function alertMsg(text, ok = false) {
    const el = $('alert');
    el.textContent = text;
    el.classList.toggle('ok', ok);
    el.hidden = !text;
    if (text) el.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }
  const fail = (e) => alertMsg(e && e.message ? e.message : 'Algo deu errado. Tente novamente.');
  const busy = (btn, on) => { btn.disabled = on; };

  function fmtDuration(s) {
    if (!s) return '';
    const m = Math.floor(s / 60);
    return `${m}:${String(Math.round(s % 60)).padStart(2, '0')}`;
  }
  function fmtSize(b) {
    if (!b) return '';
    return b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`;
  }
  const fmtDate = (iso) => new Date(iso).toLocaleDateString('pt-BR');

  /* ---------- telas ---------- */
  function renderUsage() {
    const u = state.usage;
    $('usage').textContent = !u ? '' : u.limit === null ? 'Pro, sem limite' : `${u.used} de ${u.limit} downloads hoje`;
  }

  function renderPlans() {
    const free = !state.user || state.user.plan !== 'pro';
    const sub = $('subscribe');
    const note = $('pro-note');
    sub.hidden = !(state.user && free && state.billing);
    note.hidden = false;
    if (state.user && !free) {
      note.textContent = state.user.proUntil ? `Seu Pro está ativo até ${fmtDate(state.user.proUntil)}.` : 'Seu Pro está ativo.';
    } else if (!state.billing) {
      note.textContent = 'A assinatura ainda não está aberta.';
    } else if (!state.user) {
      note.textContent = 'Entre na sua conta para assinar.';
    } else {
      note.hidden = true;
    }
  }

  function render() {
    const logged = !!state.user;
    $('view-auth').hidden = logged;
    $('view-app').hidden = !logged;
    $('who').hidden = !logged;
    if (!logged) {
      $('view-account').hidden = true;
      resetResult();
    }
    renderUsage();
    renderPlans();
    if (logged) {
      const pro = state.user.plan === 'pro';
      $('account-line').textContent = `${state.user.email}. Plano ${pro ? 'Pro' : 'Grátis'}.`;
      $('cancel-sub').hidden = !(pro && state.billing);
    }
  }

  function setMode(mode) {
    state.mode = mode;
    const login = mode === 'login';
    $('tab-login').setAttribute('aria-selected', String(login));
    $('tab-register').setAttribute('aria-selected', String(!login));
    $('auth-submit').textContent = login ? 'Entrar' : 'Criar conta';
    $('password').autocomplete = login ? 'current-password' : 'new-password';
    $('password-hint').hidden = login;
    alertMsg('');
  }

  /* ---------- conta ---------- */
  async function loadMe() {
    try {
      const me = await api('/auth/me');
      state.user = me.user;
      state.usage = me.usage;
    } catch {
      state.user = null;
      state.usage = null;
    }
    render();
  }

  async function submitAuth(ev) {
    ev.preventDefault();
    alertMsg('');
    const email = $('email').value.trim();
    const password = $('password').value;
    if (!email || !password) { alertMsg('Preencha o e-mail e a senha.'); return; }
    const btn = $('auth-submit');
    busy(btn, true);
    try {
      await api(state.mode === 'login' ? '/auth/login' : '/auth/register', { method: 'POST', body: { email, password } });
      $('password').value = '';
      await loadMe();
      await afterLogin();
    } catch (e) { fail(e); } finally { busy(btn, false); }
  }

  async function afterLogin() {
    const params = new URLSearchParams(location.search);
    if (params.get('assinatura') === 'retorno') {
      history.replaceState(null, '', '/');
      try {
        const r = await api('/billing/refresh', { method: 'POST' });
        state.user = r.user;
        await refreshUsage();
        alertMsg(r.user.plan === 'pro' ? 'Assinatura confirmada. O Pro já está ativo.' : 'Ainda não recebemos a confirmação do pagamento. Isso pode levar alguns minutos.', r.user.plan === 'pro');
      } catch (e) { fail(e); }
    }
  }

  async function refreshUsage() {
    try {
      const me = await api('/auth/me');
      state.user = me.user;
      state.usage = me.usage;
      render();
    } catch { /* mantém o que já está na tela */ }
  }

  async function logout(everywhere) {
    try { await api(everywhere ? '/auth/logout-all' : '/auth/logout', { method: 'POST' }); } catch (e) { fail(e); return; }
    state.user = null;
    state.usage = null;
    $('view-account').hidden = true;
    render();
    alertMsg(everywhere ? 'Você saiu de todos os aparelhos.' : 'Você saiu da conta.', true);
  }

  async function changePassword(ev) {
    ev.preventDefault();
    alertMsg('');
    try {
      await api('/auth/password', { method: 'POST', body: { current: $('pw-current').value, next: $('pw-next').value } });
      $('form-password').reset();
      alertMsg('Senha alterada. As outras sessões foram encerradas.', true);
    } catch (e) { fail(e); }
  }

  /* ---------- assinatura ---------- */
  async function subscribe() {
    alertMsg('');
    const btn = $('subscribe');
    busy(btn, true);
    try {
      const r = await api('/billing/subscribe', { method: 'POST' });
      location.assign(r.url);
    } catch (e) { fail(e); busy(btn, false); }
  }

  async function cancelSubscription() {
    if (!confirm('Cancelar a assinatura? O Pro continua até o fim do período já pago.')) return;
    try {
      const r = await api('/billing/cancel', { method: 'POST' });
      state.user = r.user;
      await refreshUsage();
      alertMsg('Assinatura cancelada. O Pro continua até o fim do período pago.', true);
    } catch (e) { fail(e); }
  }

  /* ---------- baixar ---------- */
  function stopPolling() { if (state.poll) { clearTimeout(state.poll); state.poll = null; } }

  function resetResult() {
    stopPolling();
    state.analysis = null;
    state.job = null;
    $('result').hidden = true;
    $('progress').hidden = true;
    $('done').hidden = true;
    $('actions').hidden = false;
    $('pick').hidden = false;
    $('download').textContent = 'Baixar';
    $('download').classList.remove('ghost');
  }

  async function analyze(ev) {
    ev.preventDefault();
    alertMsg('');
    const url = $('url').value.trim();
    if (!url) { alertMsg('Cole o link de um vídeo do TikTok ou do Instagram.'); $('url').focus(); return; }
    resetResult();
    const btn = $('analyze');
    busy(btn, true);
    btn.textContent = 'Analisando';
    try {
      const a = await api('/media/analyze', { method: 'POST', body: { url } });
      if (!a.available) { alertMsg((a.reason && a.reason.message) || 'Este vídeo não pode ser baixado.'); return; }
      state.analysis = a;
      showAnalysis(a);
    } catch (e) { fail(e); } finally { busy(btn, false); btn.textContent = 'Analisar'; }
  }

  function showAnalysis(a) {
    const v = a.video || {};
    $('video-title').textContent = v.title || 'Vídeo sem título';
    $('video-sub').textContent = [v.uploader, fmtDuration(v.durationSeconds)].filter(Boolean).join('  |  ');
    const img = $('thumb');
    img.hidden = true;
    if (v.thumbnailUrl && /^https:\/\//.test(v.thumbnailUrl)) {
      img.onload = () => { img.hidden = false; };
      img.onerror = () => { img.hidden = true; };
      img.src = v.thumbnailUrl;
    }
    const sel = $('quality');
    sel.textContent = '';
    for (const q of a.qualities) {
      const o = document.createElement('option');
      o.value = q.id;
      o.textContent = [q.label, q.sizeBytes ? `${q.sizeIsApproximate ? 'cerca de ' : ''}${fmtSize(q.sizeBytes)}` : ''].filter(Boolean).join(', ');
      sel.append(o);
    }
    $('result').hidden = false;
  }

  async function startDownload() {
    if (!state.analysis) return;
    alertMsg('');
    const btn = $('download');
    busy(btn, true);
    try {
      const job = await api('/media/download', { method: 'POST', body: { analysisId: state.analysis.analysisId, format: 'mp4', quality: $('quality').value } });
      state.job = job;
      $('actions').hidden = true;
      $('pick').hidden = true;
      $('progress').hidden = false;
      $('done').hidden = true;
      paint(job);
      poll(job.id);
    } catch (e) {
      fail(e);
      if (e.code === 'DAILY_LIMIT_REACHED') $('plans').scrollIntoView({ behavior: 'auto' });
      refreshUsage();
    } finally { busy(btn, false); }
  }

  function paint(job) {
    const pct = Math.max(0, Math.min(100, Math.round(job.progress || 0)));
    $('bar-fill').style.width = `${pct}%`;
    document.querySelector('.bar').setAttribute('aria-valuenow', String(pct));
    $('progress-text').textContent = `${STAGE[job.stage || job.status] || 'Na fila'}, ${pct}%`;
  }

  function poll(id) {
    stopPolling();
    const tick = async () => {
      try {
        const job = await api(`/media/jobs/${id}`);
        state.job = job;
        paint(job);
        if (job.status === 'completed') return finish(job);
        if (job.status === 'failed' || job.status === 'canceled' || job.status === 'expired') {
          $('progress').hidden = true;
          $('actions').hidden = false;
          $('pick').hidden = false;
          alertMsg((job.error && job.error.message) || 'O download não foi concluído.');
          refreshUsage();
          return;
        }
      } catch (e) { fail(e); return; }
      state.poll = setTimeout(tick, 1200);
    };
    state.poll = setTimeout(tick, 700);
  }

  function finish(job) {
    $('progress').hidden = true;
    const f = job.file;
    const link = $('file-link');
    const u = new URL(f.downloadUrl, location.href);
    link.href = u.pathname + u.search; // sempre no mesmo endereço da página
    link.setAttribute('download', f.name || 'video.mp4');
    $('file-info').textContent = [fmtSize(f.sizeBytes), f.width && f.height ? `${f.width}×${f.height}` : '', 'Disponível por 15 minutos'].filter(Boolean).join('  |  ');
    $('done').hidden = false;
    $('actions').hidden = false;
    $('pick').hidden = false;
    $('download').textContent = 'Baixar outra qualidade';
    $('download').classList.add('ghost');
    refreshUsage();
  }

  async function cancelJob() {
    if (!state.job) return;
    try {
      await api(`/media/jobs/${state.job.id}`, { method: 'DELETE' });
    } catch (e) { fail(e); }
  }

  /* ---------- início ---------- */
  document.addEventListener('DOMContentLoaded', async () => {
    $('tab-login').addEventListener('click', () => setMode('login'));
    $('tab-register').addEventListener('click', () => setMode('register'));
    $('form-auth').addEventListener('submit', submitAuth);
    $('form-url').addEventListener('submit', analyze);
    $('download').addEventListener('click', () => { $('download').textContent = 'Baixar'; $('download').classList.remove('ghost'); $('done').hidden = true; startDownload(); });
    $('cancel').addEventListener('click', cancelJob);
    $('subscribe').addEventListener('click', subscribe);
    $('cancel-sub').addEventListener('click', cancelSubscription);
    $('logout').addEventListener('click', () => logout(false));
    $('logout-all').addEventListener('click', () => logout(true));
    $('form-password').addEventListener('submit', changePassword);
    $('open-account').addEventListener('click', () => {
      const p = $('view-account');
      p.hidden = !p.hidden;
      if (!p.hidden) p.scrollIntoView({ behavior: 'auto' });
    });

    try {
      const b = await fetch(`${API}/billing/status`, { credentials: 'same-origin' });
      state.billing = b.ok && (await b.json()).enabled === true;
    } catch { state.billing = false; }

    await loadMe();
    if (state.user) await afterLogin();
  });
})();

/* BolPrep frontend: setup -> interview -> report.
   Talks to the n8n webhook; falls back to an offline demo when no URL is set. */
(() => {
  'use strict';

  const CFG = Object.assign(
    { WEBHOOK_URL: '', MAX_QUESTIONS: 8, REQUEST_TIMEOUT_MS: 60000, TYPES: [] },
    window.BOLPREP_CONFIG || {}
  );
  const DIMS = ['relevance', 'structure', 'depth', 'clarity'];
  const TIPS = {
    relevance: 'Answer the exact question in your first sentence, then expand.',
    structure: 'Use Point, Reason, Example, Conclusion so the panel can follow you.',
    depth: 'Go beyond the surface: give a cause, a trade-off or a concrete example from your life.',
    clarity: 'Use short, clear sentences. Pause between ideas. Hinglish and accent are fine.'
  };
  const VOICE_LANG = { English: 'en-IN', Hindi: 'hi-IN', Hinglish: 'en-IN' };
  const DEMO_MODE = !String(CFG.WEBHOOK_URL || '').trim();

  const $ = (id) => document.getElementById(id);
  const state = {
    type: null, profile: null, language: 'English', level: 1,
    showFeedback: true, speak: false,
    history: [], turns: [], current: null, pending: null, answered: 0, busy: false
  };

  /* ---------- small helpers ---------- */
  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    kids.flat().forEach((c) => n.append(c));
    return n;
  }
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const words = (s) => (s.trim() ? s.trim().split(/\s+/) : []);
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const fmt = (n) => (n == null ? '–' : n.toFixed(1));
  const levelName = (l) => ['', 'Easy', 'Medium', 'Hard'][l] || 'Easy';

  function showScreen(name) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === 'screen-' + name));
    window.scrollTo(0, 0);
  }
  function setLoading(on, text) {
    state.busy = on;
    $('loading').hidden = !on;
    if (text) $('loadingText').textContent = text;
    ['submitBtn', 'nextBtn', 'endBtn'].forEach((id) => ($(id).disabled = on));
  }
  function showError(id, msg) {
    const n = $(id);
    n.textContent = msg || '';
    n.hidden = !msg;
  }

  /* ---------- setup screen ---------- */
  function renderTypes() {
    const grid = $('typeGrid');
    grid.replaceChildren();
    CFG.TYPES.forEach((t, i) => {
      const b = el('button', {
        class: 'type', type: 'button', role: 'radio',
        'aria-checked': String(i === 0), 'data-id': t.id
      }, el('b', {}, t.label), el('small', {}, t.desc || ''));
      b.addEventListener('click', () => selectType(t.id));
      grid.append(b);
    });
    if (CFG.TYPES.length) state.type = CFG.TYPES[0].id;
  }
  function selectType(id) {
    state.type = id;
    document.querySelectorAll('.type').forEach((b) =>
      b.setAttribute('aria-checked', String(b.dataset.id === id)));
  }
  function onSetupSubmit(e) {
    e.preventDefault();
    const profile = {
      name: $('name').value.trim(),
      stream: $('stream').value.trim(),
      target: $('target').value.trim()
    };
    const missing = Object.entries(profile).filter(([, v]) => !v).map(([k]) => k);
    if (!state.type) return showError('setupError', 'Please choose an interview type.');
    if (missing.length) return showError('setupError', 'Please fill in: ' + missing.join(', ') + '.');
    showError('setupError', '');
    Object.assign(state, {
      profile, language: $('language').value, level: Number($('level').value),
      showFeedback: $('optFeedback').checked, speak: $('optSpeak').checked,
      history: [], turns: [], current: null, pending: null, answered: 0
    });
    beginInterview();
  }

  /* ---------- API layer ---------- */
  async function callWebhook(payload) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), CFG.REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(CFG.WEBHOOK_URL, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), signal: ctl.signal
      });
      if (res.status === 404) throw new Error('Webhook not found (404). Check the URL, and that the n8n workflow is active.');
      if (!res.ok) throw new Error('The interview service returned an error (' + res.status + ').');
      const text = await res.text();
      if (!text.trim()) throw new Error('The interview service sent an empty reply. Please try again.');
      try { return JSON.parse(text); } catch { throw new Error('The interview service sent a reply that is not valid JSON.'); }
    } catch (err) {
      if (err.name === 'AbortError') throw new Error('The request timed out. Please try again.');
      if (err instanceof TypeError) throw new Error('Could not reach the interview service. Check your connection and the webhook URL.');
      throw err;
    } finally { clearTimeout(timer); }
  }

  // Make the reply safe to use no matter what the model returned.
  function normalise(r) {
    if (!r || typeof r !== 'object') throw new Error('Unexpected reply from the interview service.');
    const action = ['probe', 'next', 'end'].includes(r.action) ? r.action : 'next';
    const score = {};
    DIMS.forEach((d) => { score[d] = clamp(Math.round(Number(r.score && r.score[d]) || 3), 1, 5); });
    const q = typeof r.next_question === 'string' ? r.next_question.trim() : '';
    if (action !== 'end' && !q) throw new Error('The interviewer did not return a question. Please try again.');
    return {
      score, action, next_question: q,
      better_answer: typeof r.better_answer === 'string' ? r.better_answer : '',
      next_level: clamp(Number(r.next_level) || state.level, 1, 3),
      fallback: Boolean(r._fallback)
    };
  }

  function requestTurn(answer) {
    const payload = {
      profile: state.profile, language: state.language, type: state.type,
      level: state.level, history: state.history, answer
    };
    return (DEMO_MODE ? demoTurn(payload) : callWebhook(payload)).then(normalise);
  }

  /* ---------- offline demo (used only when no webhook URL is set) ---------- */
  const DEMO = {
    UPSC: [["Tell me about your hometown and its biggest strength.", "Why do you want to join the civil services?"],
      ["What are the major developmental challenges in your hometown, and how would you address them?", "Which government policy needs reform, and why?"],
      ["Should economic growth be prioritised over environmental protection? Defend your view.", "As a District Collector, how would you handle communal tension?"]],
    'State PSC': [["Tell me about your district.", "Why do you want to serve in State administration?"],
      ["What are the main development challenges of your state?", "A farmer's complaint is ignored by a local office. What will you do?"],
      ["How would you balance welfare schemes with limited state finances?", "How would you respond to floods affecting several villages?"]],
    Banking: [["Why do you want a career in banking?", "What do you understand by KYC?"],
      ["How can banks bring financial inclusion to villages?", "A customer is angry about a delayed transaction. What do you do?"],
      ["How should banks handle rising bad loans without hurting small borrowers?", "What is the impact of digital payments on rural banking?"]],
    MBA: [["Tell me about yourself.", "Why do you want an MBA?"],
      ["Describe a time you led a team.", "Where do you see yourself five years after your MBA?"],
      ["Pitch a business idea for your city in two minutes.", "Tell me about a failure and what it changed in you."]],
    Job: [["Tell me about yourself.", "Why should we hire you?"],
      ["Tell me about a challenge you overcame.", "What is your biggest weakness?"],
      ["Describe a conflict with a teammate and how you resolved it.", "How would you prioritise three urgent tasks?"]]
  };
  const PROBE = 'Can you give a specific example from your own life to support that?';
  const CONNECTORS = /\b(because|therefore|first|second|finally|however|so that|hence|isliye|kyunki|lekin)\b|क्योंकि|इसलिए|लेकिन/gi;
  const EXAMPLES = /\b(for example|for instance|such as|jaise|once|when i)\b|जैसे|उदाहरण|\d+/gi;

  function demoScore(answer) {
    const w = words(answer).length;
    return {
      relevance: clamp(1 + (w >= 20 ? 1 : 0) + (w >= 40 ? 1 : 0) + (w >= 70 ? 1 : 0), 1, 5),
      structure: clamp(1 + Math.min((answer.match(CONNECTORS) || []).length, 3) + (w >= 50 ? 1 : 0), 1, 5),
      depth: clamp(1 + Math.min((answer.match(EXAMPLES) || []).length, 3) + (w >= 60 ? 1 : 0), 1, 5),
      clarity: clamp(2 + (w >= 15 ? 1 : 0) + (w >= 30 ? 1 : 0), 1, 5)
    };
  }
  function demoTurn(p) {
    return new Promise((resolve) => setTimeout(() => {
      const bank = DEMO[p.type] || DEMO.Job;
      const asked = new Set(p.history.filter((h) => h.role === 'assistant').map((h) => h.content));
      const lastQ = [...p.history].reverse().find((h) => h.role === 'assistant');
      const probed = Boolean(lastQ) && lastQ.content === PROBE;
      const score = demoScore(p.answer);
      const mean = avg(Object.values(score));
      const nextLevel = !p.answer ? p.level : mean >= 4 ? p.level + 1 : mean <= 2 ? p.level - 1 : p.level;
      const lvl = clamp(nextLevel, 1, 3);
      const pool = [...bank[lvl - 1], ...bank.flat()].filter((q) => !asked.has(q));
      let action = 'next';
      let question = pool[0] || '';
      if (p.answer && words(p.answer).length < 25 && !probed) {
        action = 'probe';
        question = PROBE;
      }
      if (!question) action = 'end';
      resolve({
        score, action, next_question: question, next_level: lvl,
        better_answer: 'Start with a clear one-line answer. Give one reason, then one real example from ' +
          (p.profile.stream || 'your studies') + ' or your town, and close by linking it to your goal of ' +
          (p.profile.target || 'this role') + '. (Demo mode: sample guidance, not AI.)'
      });
    }, 500));
  }

  /* ---------- interview flow ---------- */
  async function beginInterview() {
    showScreen('interview');
    $('answerBox').hidden = false;
    $('feedbackBox').hidden = true;
    setLoading(true, 'Preparing your first question…');
    try {
      const r = await requestTurn('');
      if (r.action === 'end') throw new Error('No questions are available for this selection.');
      state.history.push({ role: 'assistant', content: r.next_question });
      state.level = r.next_level || state.level;
      showQuestion({ q: r.next_question, probe: false });
    } catch (err) {
      showScreen('setup');
      showError('setupError', err.message);
    } finally { setLoading(false); }
  }

  function showQuestion(item) {
    state.current = item;
    state.pending = null;
    $('questionText').textContent = item.q;
    $('answer').value = '';
    $('wordCount').textContent = '0 words';
    $('answerBox').hidden = false;
    $('feedbackBox').hidden = true;
    showError('apiError', '');
    $('qCount').textContent = 'Question ' + (state.answered + 1) + ' of ' + CFG.MAX_QUESTIONS + (item.probe ? ' · follow-up' : '');
    $('levelBadge').textContent = levelName(state.level);
    $('barFill').style.width = Math.round((state.answered / CFG.MAX_QUESTIONS) * 100) + '%';
    speakText(item.q);
    $('answer').focus();
  }

  async function onSubmit() {
    if (state.busy) return;
    const answer = $('answer').value.trim();
    if (words(answer).length < 3) return showError('apiError', 'Please write or say a little more before submitting.');
    stopVoice();
    showError('apiError', '');
    setLoading(true, 'Your interviewer is thinking…');
    try {
      const r = await requestTurn(answer);
      state.turns.push({
        question: state.current.q, answer, level: state.level,
        score: r.fallback ? null : r.score, better: r.better_answer, estimated: r.fallback
      });
      state.history.push({ role: 'user', content: answer });
      state.answered += 1;
      state.level = r.next_level;
      const done = r.action === 'end' || state.answered >= CFG.MAX_QUESTIONS;
      if (!done) {
        state.history.push({ role: 'assistant', content: r.next_question });
        state.pending = { q: r.next_question, probe: r.action === 'probe' };
      }
      if (done) return finish();
      if (state.showFeedback) showFeedback(r); else showQuestion(state.pending);
    } catch (err) {
      showError('apiError', err.message + ' Your answer is still here, so you can retry.');
    } finally { setLoading(false); }
  }

  function showFeedback(r) {
    const row = $('scoreRow');
    row.replaceChildren();
    if (r.fallback) {
      $('fbNotice').hidden = false;
      $('fbNotice').textContent = 'The AI could not score this answer, so this turn is not included in your report.';
    } else {
      $('fbNotice').hidden = true;
      DIMS.forEach((d) => row.append(el('div', { class: 'score' }, el('b', {}, String(r.score[d])), el('span', {}, d))));
    }
    $('betterAnswer').textContent = r.better_answer || 'No sample answer was returned for this question.';
    $('answerBox').hidden = true;
    $('feedbackBox').hidden = false;
    $('nextBtn').focus();
  }

  /* ---------- report ---------- */
  function finish() {
    stopVoice();
    const scored = state.turns.filter((t) => t.score);
    const summary = $('reportSummary');
    summary.replaceChildren();
    if (!scored.length) {
      summary.append(el('p', {}, 'No scored answers yet. Answer at least one question to get a report.'));
    } else {
      const means = DIMS.map((d) => [d, avg(scored.map((t) => t.score[d]))]);
      const overall = avg(means.map((m) => m[1]));
      summary.append(el('div', { class: 'score' }, el('b', {}, fmt(overall)), el('span', {}, 'overall /5')));
      means.forEach(([d, v]) => summary.append(el('div', { class: 'score' }, el('b', {}, fmt(v)), el('span', {}, d))));
      renderFocus(means, scored);
    }
    $('reportNote').textContent = (DEMO_MODE
      ? 'Demo mode: scores come from simple rules, not AI. '
      : 'Scores come from the AI interviewer’s rubric and are practice guidance, not a prediction of any exam result. ') +
      'Accent and Hinglish are never penalised.';
    renderAnswers();
    showScreen('report');
  }

  function renderFocus(means, scored) {
    const list = $('focusList');
    list.replaceChildren();
    [...means].sort((a, b) => a[1] - b[1]).slice(0, 3).forEach(([d, v]) =>
      list.append(el('li', {}, el('b', {}, d + ' (' + fmt(v) + '/5). '), TIPS[d])));
    const worst = [...scored].sort((a, b) => avg(Object.values(a.score)) - avg(Object.values(b.score)))[0];
    $('weakCard').hidden = !worst;
    if (!worst) return;
    $('weakQ').textContent = worst.question;
    $('weakA').textContent = worst.answer;
    $('weakBetter').textContent = worst.better || 'No sample answer was returned for this question.';
  }

  function renderAnswers() {
    const box = $('allAnswers');
    box.replaceChildren();
    state.turns.forEach((t, i) => {
      const s = t.score ? DIMS.map((d) => d + ' ' + t.score[d]).join(' · ') : 'not scored (AI unavailable)';
      box.append(el('details', {},
        el('summary', {}, (i + 1) + '. ' + t.question),
        el('p', {}, t.answer),
        el('p', { class: 'note' }, levelName(t.level) + ' · ' + s),
        el('h3', {}, 'A stronger answer'),
        el('p', {}, t.better || '–')));
    });
  }

  /* ---------- voice (optional, browser-only; audio is never stored) ---------- */
  let recog = null;
  let listening = false;
  function speakText(text) {
    if (!state.speak || !('speechSynthesis' in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = VOICE_LANG[state.language] || 'en-IN';
    u.rate = 0.95;
    speechSynthesis.speak(u);
  }
  function stopVoice() {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    if (recog && listening) { try { recog.stop(); } catch { /* already stopped */ } }
  }
  function toggleMic() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return showError('apiError', 'Voice input is not supported in this browser. Please type your answer.');
    if (listening) return recog.stop();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    const base = $('answer').value.trim();
    recog = new SR();
    recog.lang = VOICE_LANG[state.language] || 'en-IN';
    recog.interimResults = true;
    recog.onresult = (e) => {
      const heard = [...e.results].map((r) => r[0].transcript).join(' ');
      $('answer').value = (base ? base + ' ' : '') + heard;
      updateCount();
    };
    recog.onerror = (e) => showError('apiError',
      e.error === 'not-allowed' ? 'Microphone is blocked. Allow it in the browser, or type instead.'
        : e.error === 'no-speech' ? 'Nothing heard. Try again closer to the mic, or type.'
        : 'Voice input stopped (' + e.error + '). You can type instead.');
    recog.onend = () => { listening = false; $('micBtn').textContent = '🎤 Speak'; };
    try { recog.start(); listening = true; $('micBtn').textContent = '⏹ Stop'; showError('apiError', ''); }
    catch { listening = false; }
  }
  function updateCount() {
    $('wordCount').textContent = words($('answer').value).length + ' words';
  }

  /* ---------- wiring ---------- */
  function init() {
    const badge = $('modeBadge');
    badge.textContent = DEMO_MODE ? 'Demo mode · no AI connected' : 'AI interviewer';
    badge.classList.toggle('demo', DEMO_MODE);
    renderTypes();
    $('setupForm').addEventListener('submit', onSetupSubmit);
    $('submitBtn').addEventListener('click', onSubmit);
    $('nextBtn').addEventListener('click', () => state.pending && showQuestion(state.pending));
    $('endBtn').addEventListener('click', finish);
    $('replayBtn').addEventListener('click', () => { const s = state.speak; state.speak = true; speakText(state.current.q); state.speak = s; });
    $('micBtn').addEventListener('click', toggleMic);
    $('answer').addEventListener('input', updateCount);
    $('answer').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) onSubmit(); });
    $('restartBtn').addEventListener('click', () => { stopVoice(); showScreen('setup'); });
  }
  init();
})();

(function(){

'use strict';

const STATE = {
  apiKey: '',
  videoUrl: '',
  videoId: null,
  liveChatId: null,
  connected: false,
  pollingTimer: null,
  nextPageToken: null,
  pollIntervalMs: 5000,
  settings: {
    chat: true,
    superChat: true,
    membership: true,
    volume: 0.7,
    voiceURI: null,
  },
  lastMessageIds: new Set(),
};

const $ = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];

const el = {};

let audioCtx = null;
let keepAliveNode = null;
let synth = window.speechSynthesis;
let speechQueue = [];
let isSpeaking = false;

function getAudioCtx() {
  if (!audioCtx) {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = new Ctor();
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

function stopPolling() {
  if (STATE.pollingTimer) {
    clearTimeout(STATE.pollingTimer);
    STATE.pollingTimer = null;
  }
}

function updateStatus(status, detail) {
  const dot = $('.status-dot');
  const text = $('.status-text');
  dot.className = 'status-dot';
  if (status === 'connected') {
    dot.classList.add('connected');
    text.textContent = detail || 'Connected to live chat';
  } else if (status === 'connecting') {
    dot.classList.add('connecting');
    text.textContent = detail || 'Connecting...';
  } else if (status === 'error') {
    dot.classList.add('error');
    text.textContent = detail || 'Error';
  } else {
    text.textContent = detail || 'Disconnected';
  }
}

function addLog(type, author, message, donation) {
  const container = $('.log-container');
  if (!container) return;
  const entry = document.createElement('div');
  entry.className = 'log-entry type-' + type;
  const time = new Date().toLocaleTimeString();
  entry.innerHTML = `<span class="time">[${time}]</span>` +
    (author ? `<span class="author">${escHtml(author)}</span>` : '') +
    (donation ? `<span class="donation">${escHtml(donation)}</span> ` : '') +
    `<span class="msg">${escHtml(message)}</span>`;
  container.appendChild(entry);
  container.scrollTop = container.scrollHeight;
}

function escHtml(s) {
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML;
}

function speak(text, type) {
  if (!text || !STATE.settings[type]) return;
  speechQueue.push({ text, type });
  processQueue();
}

function processQueue() {
  if (isSpeaking || speechQueue.length === 0) return;
  const item = speechQueue.shift();
  isSpeaking = true;
  playChime(item.type).then(() => {
    doSpeak(item.text).then(() => {
      isSpeaking = false;
      processQueue();
    });
  });
}

function playChime(type) {
  return new Promise(resolve => {
    try {
      const ctx = getAudioCtx();
      if (!ctx) { resolve(); return; }
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      const vol = STATE.settings.volume * 0.3;
      if (type === 'superChat') {
        osc.frequency.setValueAtTime(880, now);
        osc.frequency.setValueAtTime(1100, now + 0.15);
        gain.gain.setValueAtTime(vol, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
        osc.start(now);
        osc.stop(now + 0.5);
      } else if (type === 'membership') {
        osc.frequency.setValueAtTime(660, now);
        osc.frequency.setValueAtTime(880, now + 0.12);
        gain.gain.setValueAtTime(vol, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
        osc.start(now);
        osc.stop(now + 0.4);
      } else {
        osc.frequency.setValueAtTime(520, now);
        gain.gain.setValueAtTime(vol, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
        osc.start(now);
        osc.stop(now + 0.2);
      }
      osc.onended = resolve;
    } catch(e) {
      resolve();
    }
  });
}

function doSpeak(text) {
  return new Promise(resolve => {
    if (!synth || !text) { resolve(); return; }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.volume = STATE.settings.volume;
    u.rate = 0.95;
    u.pitch = 1.0;
    if (STATE.settings.voiceURI) {
      const voices = synth.getVoices();
      const match = voices.find(v => v.voiceURI === STATE.settings.voiceURI);
      if (match) u.voice = match;
    }
    u.onend = resolve;
    u.onerror = resolve;
    synth.speak(u);
  });
}

function startKeepAlive() {
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;
    if (keepAliveNode) return;
    const bufSize = ctx.sampleRate;
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      data[i] = Math.sin(2 * Math.PI * 55 * i / ctx.sampleRate) * 0.0001;
    }
    keepAliveNode = ctx.createBufferSource();
    keepAliveNode.buffer = buf;
    keepAliveNode.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    keepAliveNode.connect(gain);
    gain.connect(ctx.destination);
    keepAliveNode.start();
  } catch(e) {}
}

function stopKeepAlive() {
  if (keepAliveNode) {
    try { keepAliveNode.stop(); } catch(e) {}
    keepAliveNode.disconnect();
    keepAliveNode = null;
  }
}

function parseYouTubeUrl(url) {
  if (!url) return null;
  const s = url.trim();
  let m;
  m = s.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/live\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/);
  if (m) return m[1];
  m = s.match(/^([a-zA-Z0-9_-]{11})$/);
  if (m) return m[1];
  return null;
}

async function fetchLiveChatId(videoId) {
  const url = `https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails&id=${videoId}&key=${STATE.apiKey}`;
  const res = await fetch(url);
  if (!res.ok) {
    if (res.status === 403) throw new Error('Invalid API key or quota exceeded');
    if (res.status === 404) throw new Error('Video not found');
    throw new Error(`API error: ${res.status}`);
  }
  const data = await res.json();
  if (!data.items || data.items.length === 0) throw new Error('Video not found');
  const details = data.items[0].liveStreamingDetails;
  if (!details || !details.activeLiveChatId) throw new Error('This video is not currently live');
  return details.activeLiveChatId;
}

async function pollMessages() {
  if (!STATE.liveChatId || !STATE.apiKey) return;
  try {
    let url = `https://www.googleapis.com/youtube/v3/liveChat/messages?liveChatId=${STATE.liveChatId}&part=snippet,authorDetails&key=${STATE.apiKey}`;
    if (STATE.nextPageToken) url += `&pageToken=${STATE.nextPageToken}`;
    const res = await fetch(url);
    if (!res.ok) {
      if (res.status === 403) throw new Error('Access denied - check API key');
      if (res.status === 404) throw new Error('Live chat not found - stream may have ended');
      throw new Error(`Poll error: ${res.status}`);
    }
    const data = await res.json();
    STATE.nextPageToken = data.nextPageToken || null;
    if (data.pollingIntervalMs) STATE.pollIntervalMs = data.pollingIntervalMs;
    const items = data.items || [];
    for (const msg of items) {
      if (STATE.lastMessageIds.has(msg.id)) continue;
      STATE.lastMessageIds.add(msg.id);
      processMessage(msg);
    }
    if (STATE.lastMessageIds.size > 10000) {
      const arr = [...STATE.lastMessageIds];
      STATE.lastMessageIds = new Set(arr.slice(arr.length - 5000));
    }
  } catch(e) {
    addLog('chat', 'System', `Poll error: ${e.message}`);
    if (e.message.includes('ended') || e.message.includes('not found')) {
      disconnect();
      updateStatus('error', 'Stream ended');
      return;
    }
  }
  if (STATE.connected) {
    STATE.pollingTimer = setTimeout(pollMessages, STATE.pollIntervalMs);
  }
}

function processMessage(msg) {
  const snippet = msg.snippet;
  const author = (msg.authorDetails && msg.authorDetails.displayName) || 'Unknown';
  const type = snippet.type;
  let text = '';
  let logMsg = '';
  let donationAmount = null;

  switch (type) {
    case 'textMessageEvent':
      if (!STATE.settings.chat) return;
      text = `${author} says: ${snippet.displayMessage}`;
      logMsg = snippet.displayMessage;
      addLog('chat', author, logMsg);
      speak(text, 'chat');
      break;

    case 'superChatEvent':
      if (!STATE.settings.superChat) return;
      const sc = snippet.superChatDetails;
      const amount = sc && sc.amountDisplayString ? sc.amountDisplayString : '';
      donationAmount = amount;
      text = `Super chat from ${author}: ${amount}. ${snippet.displayMessage || ''}`;
      logMsg = snippet.displayMessage || '(no message)';
      addLog('superchat', author, logMsg, amount);
      speak(text, 'superChat');
      break;

    case 'superStickerEvent':
      if (!STATE.settings.superChat) return;
      const ss = snippet.superStickerDetails;
      const stickerAmount = ss && ss.amountDisplayString ? ss.amountDisplayString : '';
      donationAmount = stickerAmount;
      text = `Super sticker from ${author}: ${stickerAmount}`;
      logMsg = `Sent a super sticker${stickerAmount ? ' ' + stickerAmount : ''}`;
      addLog('superchat', author, logMsg, stickerAmount);
      speak(text, 'superChat');
      break;

    case 'memberMilestoneEvent':
      if (!STATE.settings.membership) return;
      const mm = snippet.memberMilestoneDetails;
      const level = mm ? mm.memberLevelName || 'member' : 'member';
      const months = mm ? mm.memberMonth || '' : '';
      text = `${author} reached a milestone: ${level}${months ? ' for ' + months + ' months' : ''}`;
      logMsg = `${level} milestone${months ? ' — ' + months + ' months' : ''}`;
      addLog('membership', author, logMsg);
      speak(text, 'membership');
      break;

    case 'membershipGiftEvent':
      if (!STATE.settings.membership) return;
      const mg = snippet.membershipGiftDetails;
      const count = mg ? mg.giftMembershipsCount || 1 : 1;
      const giftLevel = mg ? mg.membershipLevelName || 'member' : 'member';
      text = `${author} gifted ${count} ${giftLevel} membership${count > 1 ? 's' : ''}!`;
      logMsg = `Gifted ${count} membership${count > 1 ? 's' : ''}`;
      addLog('membership', author, logMsg);
      speak(text, 'membership');
      break;

    case 'membershipMessageEvent':
      if (!STATE.settings.membership) return;
      const mem = snippet.membershipMessageDetails;
      const memLevel = mem ? mem.membershipLevelName || 'member' : 'member';
      text = `${author} (${memLevel}): ${snippet.displayMessage || ''}`;
      logMsg = snippet.displayMessage || '(message)';
      addLog('membership', author, logMsg);
      speak(text, 'membership');
      break;
  }
}

async function connect() {
  const urlInput = $('#urlInput');
  const keyInput = $('#keyInput');
  const connectBtn = $('#connectBtn');

  const url = urlInput.value.trim();
  const key = keyInput.value.trim();
  if (!url) { urlInput.focus(); urlInput.classList.add('error'); return; }
  if (!key) { keyInput.focus(); keyInput.classList.add('error'); return; }

  const videoId = parseYouTubeUrl(url);
  if (!videoId) {
    urlInput.classList.add('error');
    updateStatus('error', 'Invalid YouTube URL');
    return;
  }

  getAudioCtx();

  STATE.apiKey = key;
  STATE.videoUrl = url;
  STATE.videoId = videoId;
  connectBtn.disabled = true;
  updateStatus('connecting', 'Fetching live chat...');
  urlInput.classList.remove('error');
  keyInput.classList.remove('error');

  try {
    STATE.liveChatId = await fetchLiveChatId(videoId);
    STATE.connected = true;
    STATE.nextPageToken = null;
    STATE.lastMessageIds.clear();
    updateStatus('connected', 'Monitoring live chat');
    connectBtn.textContent = 'Disconnect';
    connectBtn.className = 'btn btn-danger';
    toggleSettings(false);
    startKeepAlive();
    pollMessages();
  } catch(e) {
    updateStatus('error', e.message);
    addLog('chat', 'System', `Connection failed: ${e.message}`);
    connectBtn.disabled = false;
  }
}

function disconnect() {
  stopPolling();
  stopKeepAlive();
  if (synth) synth.cancel();
  speechQueue = [];
  isSpeaking = false;
  STATE.connected = false;
  STATE.liveChatId = null;
  STATE.nextPageToken = null;
  const btn = $('#connectBtn');
  btn.textContent = 'Connect to Live Chat';
  btn.className = 'btn btn-primary';
  btn.disabled = false;
  updateStatus('disconnected');
  toggleSettings(true);
}

function toggleSettings(enabled) {
  $$('.setting-control').forEach(el => {
    const input = el.querySelector('input, select');
    if (input) input.disabled = !enabled;
  });
}

function populateVoices() {
  const voices = synth.getVoices();
  const sel = $('#voiceSelect');
  if (!sel) return;
  const currentVal = sel.value;
  sel.innerHTML = '<option value="">System default voice</option>';
  const grouped = {};
  for (const v of voices) {
    const lang = v.lang || 'unknown';
    if (!grouped[lang]) grouped[lang] = [];
    grouped[lang].push(v);
  }
  const langNames = Object.keys(grouped).sort();
  for (const lang of langNames) {
    const optgroup = document.createElement('optgroup');
    optgroup.label = lang;
    for (const v of grouped[lang]) {
      const opt = document.createElement('option');
      opt.value = v.voiceURI;
      opt.textContent = `${v.name}${v.localService ? '' : ' (remote)'}`;
      optgroup.appendChild(opt);
    }
    sel.appendChild(optgroup);
  }
  if (currentVal && [...sel.options].some(o => o.value === currentVal)) {
    sel.value = currentVal;
  }
  const countEl = $('#voiceCount');
  if (countEl) countEl.textContent = voices.length + ' available';
}

function testSound() {
  playChime('superChat');
}

function testVoice() {
  const voices = synth.getVoices();
  const selectedURI = STATE.settings.voiceURI;
  const match = voices.find(v => v.voiceURI === selectedURI);
  const name = match ? match.name : 'default voice';
  speak(`Hello! This is ${name}. Welcome to Stream T T S.`, 'chat');
}

function init() {
  el.urlInput = $('#urlInput');
  el.keyInput = $('#keyInput');
  el.connectBtn = $('#connectBtn');
  el.voiceSelect = $('#voiceSelect');
  el.chatToggle = $('#chatToggle');
  el.superChatToggle = $('#superChatToggle');
  el.membershipToggle = $('#membershipToggle');
  el.volumeSlider = $('#volumeSlider');
  el.volumeValue = $('#volumeValue');
  el.testSoundBtn = $('#testSoundBtn');
  el.testVoiceBtn = $('#testVoiceBtn');
  el.logContainer = $('.log-container');
  el.settings = $$('.setting-control');

  el.connectBtn.addEventListener('click', () => {
    if (STATE.connected) disconnect();
    else connect();
  });

  el.urlInput.addEventListener('input', () => el.urlInput.classList.remove('error'));
  el.keyInput.addEventListener('input', () => el.keyInput.classList.remove('error'));

  el.voiceSelect.addEventListener('change', () => {
    STATE.settings.voiceURI = el.voiceSelect.value || null;
  });

  el.chatToggle.addEventListener('change', () => {
    STATE.settings.chat = el.chatToggle.checked;
  });
  el.superChatToggle.addEventListener('change', () => {
    STATE.settings.superChat = el.superChatToggle.checked;
  });
  el.membershipToggle.addEventListener('change', () => {
    STATE.settings.membership = el.membershipToggle.checked;
  });

  el.volumeSlider.addEventListener('input', () => {
    const v = parseFloat(el.volumeSlider.value);
    STATE.settings.volume = v;
    const pct = Math.round(v * 100);
    el.volumeValue.textContent = pct + '%';
  });

  el.testSoundBtn.addEventListener('click', testSound);
  el.testVoiceBtn.addEventListener('click', testVoice);

  if (synth) {
    populateVoices();
    synth.addEventListener('voiceschanged', populateVoices);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && STATE.connected) startKeepAlive();
  });

  $('#clearLogBtn').addEventListener('click', () => {
    const container = $('.log-container');
    if (container) container.innerHTML = '';
  });
}

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();

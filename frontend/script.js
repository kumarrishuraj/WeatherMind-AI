/**
 * WeatherMind AI — script.js
 * Production-level frontend: structured JSON, charts, forecast,
 * dark mode, voice input, chat history, typewriter effect.
 */
'use strict';

/* ─── CONFIG ─── */
const CONFIG = {
  apiUrl:     'https://weathermind-ai.onrender.com/chat',
  healthUrl:  'https://weathermind-ai.onrender.com/health',
  timeout:    18000,
  raindrops:  80,
  stars:      60,
  typeSpeed:  18,  // ms per char for typewriter effect
};

/* ─── DOM ─── */
const $ = id => document.getElementById(id);
const DOM = {
  chatMessages:    $('chatMessages'),
  chatInput:       $('chatInput'),
  sendBtn:         $('sendBtn'),
  typingIndicator: $('typingIndicator'),
  statusDot:       $('statusDot'),
  statusLabel:     $('statusLabel'),
  statusPill:      $('statusPill'),
  rainContainer:   $('rainContainer'),
  starsLayer:      $('starsLayer'),
  // weather card
  weatherSkeleton: $('weatherSkeleton'),
  weatherData:     $('weatherData'),
  weatherIcon:     $('weatherIcon'),
  cityName:        $('cityName'),
  conditionLabel:  $('conditionLabel'),
  weatherTemp:     $('weatherTemp'),
  feelsLikeEl:     $('feelsLikeEl'),
  humidityValue:   $('humidityValue'),
  windValue:       $('windValue'),
  pressureValue:   $('pressureValue'),
  visibilityValue: $('visibilityValue'),
  rainRingFill:    $('rainRingFill'),
  rainPct:         $('rainPct'),
  weatherUpdatedTime: $('weatherUpdatedTime'),
  // sections
  forecastSection: $('forecastSection'),
  forecastScroll:  $('forecastScroll'),
  chartsSection:   $('chartsSection'),
  // controls
  themeToggle:     $('themeToggle'),
  themeIcon:       $('themeIcon'),
  clearBtn:        $('clearBtn'),
  micBtn:          $('micBtn'),
};

/* ─── STATE ─── */
const state = {
  isLoading:   false,
  isDark:      true,
  isRecording: false,
  tempChart:   null,
  rainChart:   null,
};

/* ─── ICON MAP (OpenWeather icon code → emoji) ─── */
const OW_ICON_MAP = {
  '01d':'☀️','01n':'🌙','02d':'⛅','02n':'🌥️',
  '03d':'☁️','03n':'☁️','04d':'☁️','04n':'☁️',
  '09d':'🌧️','09n':'🌧️','10d':'🌦️','10n':'🌧️',
  '11d':'⛈️','11n':'⛈️','13d':'❄️','13n':'❄️',
  '50d':'🌫️','50n':'🌫️',
};
function iconEmoji(code = '01d') {
  return OW_ICON_MAP[code] ?? '🌤️';
}

/* ─── KEYWORD HIGHLIGHT ─── */
const KW = [
  [/\b(temperature|temp|degree|celsius|fahrenheit|°C|°F|hot|cold|warm|cool)\b/gi, 'hl-temp',     '🌡️'],
  [/\b(rain|raining|rainy|rainfall|shower|drizzle|precipitation|storm|thunderstorm)\b/gi, 'hl-rain', '🌧️'],
  [/\b(humidity|humid|moisture)\b/gi, 'hl-humidity', '💧'],
  [/\b(wind|windy|breeze|gust)\b/gi,  'hl-wind',     '💨'],
  [/\b(sun|sunny|sunshine|clear|UV)\b/gi, 'hl-sun',  '☀️'],
  [/\b(snow|snowy|blizzard|frost|freeze|icy)\b/gi, 'hl-snow', '❄️'],
];
function highlightKeywords(text) {
  let html = text
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  for (const [pat, cls, em] of KW) {
    html = html.replace(pat, m =>
      `<span class="${cls}">${m}<span class="weather-emoji">${em}</span></span>`);
    pat.lastIndex = 0;
  }
  return html;
}

/* ─── TIME ─── */
function fmtTime(d = new Date()) {
  return d.toLocaleTimeString('en-US', { hour:'2-digit', minute:'2-digit' });
}
function fmtDate(str) {
  // "2026-04-28" → "Mon, Apr 28"
  const d = new Date(str + 'T12:00:00');
  return d.toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric' });
}

/* ─── BACKGROUND / THEME ─── */
function buildRaindrops() {
  if (DOM.rainContainer.children.length > 0) return;
  for (let i = 0; i < CONFIG.raindrops; i++) {
    const d = document.createElement('div');
    d.className = 'raindrop';
    d.style.cssText = `left:${Math.random()*100}%;height:${Math.random()*18+10}px;animation-duration:${Math.random()*.6+.5}s;animation-delay:${Math.random()*2}s;opacity:${Math.random()*.4+.3};`;
    DOM.rainContainer.appendChild(d);
  }
}
function buildStars() {
  for (let i = 0; i < CONFIG.stars; i++) {
    const s = document.createElement('div');
    s.className = 'star';
    const sz = Math.random()*2.5+1;
    s.style.cssText = `width:${sz}px;height:${sz}px;top:${Math.random()*70}%;left:${Math.random()*100}%;animation-duration:${Math.random()*3+2}s;animation-delay:${Math.random()*3}s;`;
    DOM.starsLayer.appendChild(s);
  }
}
function animateBackground(description = '', icon = '01d') {
  const lc  = description.toLowerCase();
  const isRain  = /rain|storm|drizzle|shower|thunder|precipitation/.test(lc);
  const isNight = icon.endsWith('n');
  DOM.rainContainer.classList.toggle('active', isRain);
  DOM.starsLayer.classList.toggle('visible', isNight);
  document.body.dataset.weather = isRain ? 'rainy' : isNight ? 'night' : 'day';
}

/* ─── DARK / LIGHT THEME ─── */
function applyTheme(dark) {
  state.isDark = dark;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  DOM.themeIcon.textContent = dark ? '🌙' : '☀️';
  localStorage.setItem('wm_theme', dark ? 'dark' : 'light');
  rebuildCharts();
}
function initTheme() {
  const saved = localStorage.getItem('wm_theme');
  applyTheme(saved ? saved === 'dark' : true);
}

/* ─── STATUS ─── */
function setStatus(online, label = '') {
  DOM.statusLabel.textContent = label || (online ? 'Online' : 'Offline');
  DOM.statusPill.classList.toggle('offline', !online);
}

/* ─── LOADING ─── */
function setLoading(v) {
  state.isLoading      = v;
  DOM.sendBtn.disabled = v;
  DOM.chatInput.disabled = v;
  DOM.typingIndicator.classList.toggle('hidden', !v);
  if (v) scrollToBottom();
}

/* ─── SCROLL ─── */
function scrollToBottom() {
  requestAnimationFrame(() => {
    DOM.chatMessages.scrollTo({ top: DOM.chatMessages.scrollHeight, behavior:'smooth' });
  });
}

/* ─── TYPEWRITER ─── */
function typewrite(el, text, speed = CONFIG.typeSpeed) {
  return new Promise(resolve => {
    let i = 0;
    const safe = escapeHtml(text);
    const full = highlightKeywords(text);
    // First type plain text, then swap to highlighted version
    const interval = setInterval(() => {
      el.textContent = text.slice(0, ++i);
      scrollToBottom();
      if (i >= text.length) {
        clearInterval(interval);
        el.innerHTML = full;
        scrollToBottom();
        resolve();
      }
    }, speed);
  });
}
function escapeHtml(t) {
  return t.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

/* ─── APPEND MESSAGE ─── */
function appendMessage(role, text, animate = false) {
  const row = document.createElement('div');
  row.className = `message-row ${role === 'user' ? 'user-row' : 'bot-row'}`;

  const avatar = document.createElement('div');
  avatar.className = role === 'user' ? 'user-avatar' : 'bot-avatar-msg';
  avatar.setAttribute('aria-hidden','true');
  avatar.textContent = role === 'user' ? '👤' : '🤖';

  const bubble = document.createElement('div');
  bubble.className = `bubble ${role === 'user' ? 'user-bubble' : 'bot-bubble'}`;
  if (role === 'error') bubble.classList.add('error-bubble');

  const content = document.createElement('span');
  content.className = 'bubble-content';

  if (role === 'user') {
    content.textContent = text;
  } else if (animate) {
    // will be filled by typewrite
  } else {
    content.innerHTML = highlightKeywords(text);
  }

  const time = document.createElement('span');
  time.className = 'bubble-time';
  time.textContent = fmtTime();

  bubble.appendChild(content);
  bubble.appendChild(time);
  row.appendChild(avatar);
  row.appendChild(bubble);
  DOM.chatMessages.appendChild(row);
  scrollToBottom();

  return { row, content };
}

/* ─── FOLLOWUP CHIPS ─── */
function appendFollowupChips(city) {
  const chips = [
    `What about tomorrow in ${city}?`,
    `Show forecast for ${city}`,
    `How's the humidity in ${city}?`,
    `Is it windy in ${city}?`,
  ];
  const wrapper = document.createElement('div');
  wrapper.className = 'message-row bot-row';
  const inner = document.createElement('div');
  inner.className = 'followup-chips';
  chips.forEach(q => {
    const btn = document.createElement('button');
    btn.className = 'followup-chip';
    btn.textContent = q;
    btn.addEventListener('click', () => {
      DOM.chatInput.value = q;
      sendMessage();
      wrapper.remove();
    });
    inner.appendChild(btn);
  });
  wrapper.appendChild(inner);
  DOM.chatMessages.appendChild(wrapper);
  scrollToBottom();
}

/* ─── WEATHER CARD UPDATE ─── */
function updateWeatherCard(data) {
  DOM.weatherSkeleton.style.display = 'none';
  DOM.weatherData.classList.remove('hidden');

  DOM.weatherIcon.textContent    = iconEmoji(data.icon);
  DOM.cityName.textContent       = `${data.city}${data.country ? ', ' + data.country : ''}`;
  DOM.conditionLabel.textContent = data.description || '—';
  DOM.weatherTemp.textContent    = `${Math.round(data.temperature)}°C`;
  DOM.feelsLikeEl.textContent    = `Feels like ${Math.round(data.feels_like ?? data.temperature)}°C`;
  DOM.humidityValue.textContent  = `${data.humidity}%`;
  DOM.windValue.textContent      = `${data.wind} m/s`;
  DOM.pressureValue.textContent  = `${data.pressure} hPa`;
  DOM.visibilityValue.textContent = `${data.visibility ?? '—'} km`;
  DOM.weatherUpdatedTime.textContent = `Updated ${fmtTime()}`;

  // rain ring
  const rp = data.rain_probability ?? 0;
  DOM.rainPct.textContent = `${Math.round(rp)}%`;
  const circ = 2 * Math.PI * 32; // 201
  const offset = circ - (rp / 100) * circ;
  DOM.rainRingFill.style.strokeDashoffset = offset;
  // colour: green → yellow → red
  const hue = Math.round(120 - (rp / 100) * 120);
  DOM.rainRingFill.style.stroke = `hsl(${hue},80%,60%)`;

  animateBackground(data.description, data.icon);
}

/* ─── FORECAST CARDS ─── */
function renderForecast(forecast, city) {
  if (!forecast || forecast.length === 0) {
    DOM.forecastSection.classList.add('hidden');
    return;
  }
  DOM.forecastSection.classList.remove('hidden');
  DOM.forecastScroll.innerHTML = '';
  forecast.forEach(f => {
    const card = document.createElement('div');
    card.className = 'forecast-card';
    card.innerHTML = `
      <div class="forecast-date">${fmtDate(f.date)}</div>
      <span class="forecast-icon">${iconEmoji(f.icon)}</span>
      <div class="forecast-temp">${Math.round(f.temp)}°C</div>
      <div class="forecast-temp-range">${Math.round(f.temp_min)}° / ${Math.round(f.temp_max)}°</div>
      <div class="forecast-rain">🌧️ ${f.rain_chance}%</div>
      <div class="forecast-desc">${f.description}</div>
    `;
    DOM.forecastScroll.appendChild(card);
  });
}

/* ─── CHARTS ─── */
function getChartDefaults() {
  const dark = state.isDark;
  return {
    gridColor:  dark ? 'rgba(255,255,255,.08)' : 'rgba(0,0,0,.08)',
    textColor:  dark ? '#a8c0dd' : '#334e68',
    tooltipBg:  dark ? '#0d2b5e' : '#fff',
  };
}

function destroyCharts() {
  if (state.tempChart) { state.tempChart.destroy(); state.tempChart = null; }
}

function rebuildCharts() {
  if (state.lastHourly) renderCharts(state.lastHourly);
}

function renderCharts(hourly) {
  if (!hourly || hourly.length === 0) {
    DOM.chartsSection.classList.add('hidden');
    return;
  }
  state.lastHourly = hourly;
  DOM.chartsSection.classList.remove('hidden');
  destroyCharts();

  const { gridColor, textColor, tooltipBg } = getChartDefaults();

  // Convert UTC timestamps to local time labels
  const labels = hourly.map((h, i) => {
    if (i === 0) return 'Now';
    // h.time is "YYYY-MM-DD HH:MM:SS" in UTC — parse as UTC then format as local
    const utcDate = new Date(h.time.replace(' ', 'T') + 'Z');
    return utcDate.toLocaleTimeString('en-US', { hour: 'numeric', hour12: true }); // "5 PM", "7 PM"
  });
  const temps = hourly.map(h => h.temp);

  const baseOpts = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: tooltipBg,
        titleColor: textColor,
        bodyColor: textColor,
        borderColor: 'rgba(56,189,248,.3)',
        borderWidth: 1,
        callbacks: { label: ctx => `${ctx.parsed.y}°C` },
      },
    },
    scales: {
      x: { ticks:{ color:textColor, font:{size:11} }, grid:{ color:gridColor } },
      y: { ticks:{ color:textColor, font:{size:11}, callback: v => v + '°C' }, grid:{ color:gridColor } },
    },
  };

  state.tempChart = new Chart($('tempChart'), {
    type: 'line',
    data: {
      labels,
      datasets: [{
        data: temps,
        borderColor: '#38bdf8',
        backgroundColor: 'rgba(56,189,248,.12)',
        pointBackgroundColor: '#38bdf8',
        pointRadius: 5,
        pointHoverRadius: 7,
        borderWidth: 2.5,
        fill: true,
        tension: 0.4,
      }],
    },
    options: baseOpts,
  });
}

/* ─── API CALL ─── */
async function callChatAPI(message) {
  const ctrl = new AbortController();
  const tid  = setTimeout(() => ctrl.abort(), CONFIG.timeout);
  try {
    const res = await fetch(CONFIG.apiUrl, {
      method:  'POST',
      headers: { 'Content-Type':'application/json' },
      body:    JSON.stringify({ message }),
      signal:  ctrl.signal,
    });
    clearTimeout(tid);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
    if (data.error) throw new Error(data.error);
    return data;
  } catch (err) {
    clearTimeout(tid);
    if (err.name === 'AbortError') throw new Error('Request timed out. Is the Flask server running?');
    throw err;
  }
}

/* ─── SEND MESSAGE ─── */
async function sendMessage() {
  const raw = DOM.chatInput.value.trim();
  if (!raw || state.isLoading) return;

  DOM.chatInput.value = '';
  DOM.chatInput.style.height = 'auto';

  // Remove old suggestion chips
  document.querySelector('.welcome-message')?.remove();

  appendMessage('user', raw);
  setLoading(true);
  setStatus(true, 'Thinking…');

  try {
    const data = await callChatAPI(raw);

    // ── Render bot bubble with typewriter ──
    const { content } = appendMessage('bot', '', true);
    await typewrite(content, data.summary || 'Here is the weather information.');

    // ── For non-weather queries, only show the message — keep existing card data ──
    if (data.type !== 'non_weather') {
      // ── Update weather card ──
      updateWeatherCard(data);

      // ── Forecast ──
      renderForecast(data.forecast, data.city);

      // ── Charts ──
      renderCharts(data.hourly);

      // ── Followup chips ──
      if (data.city) appendFollowupChips(data.city);
    }

    setStatus(true, 'Online');

    // ── Save to history ──
    saveHistory(raw, data.summary, data);

  } catch (err) {
    console.error('[WeatherMind] Error:', err);
    const msg = err.message.includes('timed out')
      ? '⏳ The server took too long. Make sure Flask is running on port 5000.'
      : err.message.includes('fetch') || err.message.includes('Failed')
      ? '🔌 Cannot reach the server. Start Flask with: python app.py'
      : `❌ ${err.message}`;
    appendMessage('error', msg);
    setStatus(false, 'Offline');
  } finally {
    setLoading(false);
  }
}

/* ─── CHAT HISTORY ─── */
const HISTORY_KEY = 'wm_chat_history';
function saveHistory(userMsg, botSummary, data) {
  try {
    const hist = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    hist.push({
      ts: Date.now(),
      user: userMsg,
      bot: botSummary,
      city: data?.city,
      type: data?.type,
    });
    // Keep last 30 messages
    if (hist.length > 30) hist.splice(0, hist.length - 30);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(hist));
  } catch (_) {}
}
function clearHistory() {
  localStorage.removeItem(HISTORY_KEY);
}

/* ─── VOICE INPUT ─── */
function initVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    DOM.micBtn.title = 'Voice input not supported in this browser';
    DOM.micBtn.style.opacity = '.4';
    return;
  }
  const recognition = new SR();
  recognition.lang         = 'en-US';
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  recognition.onstart = () => {
    state.isRecording = true;
    DOM.micBtn.classList.add('recording');
  };
  recognition.onend = () => {
    state.isRecording = false;
    DOM.micBtn.classList.remove('recording');
  };
  recognition.onresult = e => {
    const transcript = Array.from(e.results)
      .map(r => r[0].transcript).join('');
    DOM.chatInput.value = transcript;
    autoResize(DOM.chatInput);
    if (e.results[e.results.length - 1].isFinal) {
      sendMessage();
    }
  };
  recognition.onerror = () => {
    state.isRecording = false;
    DOM.micBtn.classList.remove('recording');
  };

  DOM.micBtn.addEventListener('click', () => {
    if (state.isRecording) {
      recognition.stop();
    } else {
      recognition.start();
    }
  });
}

/* ─── WELCOME ─── */
function renderWelcome() {
  const suggestions = [
    "Will it rain in Delhi today? 🌧️",
    "What's the temperature in London?",
    "Show forecast for Tokyo",
    "How windy is it in New York?",
  ];
  const w = document.createElement('div');
  w.className = 'welcome-message';
  w.innerHTML = `
    <div class="welcome-icon">🌤️</div>
    <div class="welcome-title">Hello! I'm WeatherMind AI</div>
    <div class="welcome-text">Ask me about rain, temperature, wind, humidity, or forecasts for any city in the world.</div>
    <div class="suggestion-chips">
      ${suggestions.map(s => `<button class="chip" type="button">${s}</button>`).join('')}
    </div>
  `;
  DOM.chatMessages.appendChild(w);
  w.querySelectorAll('.chip').forEach(chip => {
    chip.addEventListener('click', () => {
      DOM.chatInput.value = chip.textContent.replace(/\s*[^\w\s,?.']+\s*$/, '').trim();
      sendMessage();
    });
  });
}

/* ─── AUTO RESIZE TEXTAREA ─── */
function autoResize(el) {
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
}

/* ─── HEALTH CHECK ─── */
async function checkHealth() {
  try {
    const r = await fetch(CONFIG.healthUrl, { signal: AbortSignal.timeout(3000) });
    if (r.ok) { setStatus(true, 'Online'); return true; }
  } catch (_) {}
  setStatus(false, 'Offline');
  return false;
}

/* ─── SILENT INITIAL WEATHER CARD LOAD ─── */

/**
 * Silently loads weather data and populates the card + charts + forecast.
 * Accepts either a response data object or a city name.
 */
async function loadWeatherCardSilent(cityOrData) {
  try {
    let data;
    if (typeof cityOrData === 'string') {
      data = await callChatAPI(`What is the current weather in ${cityOrData} today?`);
    } else {
      data = cityOrData; // Already fetched data
    }
    if (data && !data.error) {
      updateWeatherCard(data);
      renderCharts(data.hourly);
      renderForecast(data.forecast, data.city);
    }
  } catch (_) {
    // Silent fail — skeleton stays, user can ask manually
  }
}

/**
 * Fetch weather by lat/lon from the backend /weather-by-coords endpoint.
 */
async function fetchWeatherByCoords(lat, lon) {
  try {
    const res = await fetch(`${CONFIG.apiUrl.replace('/chat', '/weather-by-coords')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat, lon }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    return data;
  } catch (err) {
    console.warn('[WeatherMind] Coords fetch failed:', err);
    return null;
  }
}

/**
 * On startup: try geolocation → send coords to backend → load card.
 * Falls back to default city if location unavailable.
 */
function initWeatherCard() {
  const DEFAULT_CITY = 'Jalandhar';

  if (!navigator.geolocation) {
    loadWeatherCardSilent(DEFAULT_CITY);
    return;
  }

  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const { latitude: lat, longitude: lon } = pos.coords;
      console.info(`[WeatherMind] Location: ${lat}, ${lon}`);
      const data = await fetchWeatherByCoords(lat, lon);
      if (data && !data.error) {
        loadWeatherCardSilent(data);
      } else {
        loadWeatherCardSilent(DEFAULT_CITY);
      }
    },
    () => loadWeatherCardSilent(DEFAULT_CITY),  // Permission denied → fallback
    { timeout: 5000 }
  );
}

/* ─── EVENTS ─── */
function bindEvents() {
  DOM.sendBtn.addEventListener('click', sendMessage);
  DOM.chatInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });
  DOM.chatInput.addEventListener('input', () => autoResize(DOM.chatInput));
  DOM.chatInput.addEventListener('paste', () => setTimeout(() => autoResize(DOM.chatInput), 0));

  DOM.themeToggle.addEventListener('click', () => applyTheme(!state.isDark));

  DOM.clearBtn.addEventListener('click', () => {
    if (!confirm('Clear the conversation?')) return;
    DOM.chatMessages.innerHTML = '';
    DOM.forecastSection.classList.add('hidden');
    DOM.chartsSection.classList.add('hidden');
    DOM.weatherData.classList.add('hidden');
    DOM.weatherSkeleton.style.display = '';
    destroyCharts();
    clearHistory();
    renderWelcome();
    initWeatherCard(); // re-load weather card after clearing
  });

  window.addEventListener('online',  () => setStatus(true,  'Online'));
  window.addEventListener('offline', () => setStatus(false, 'Offline'));
}

/* ─── INIT ─── */
function init() {
  initTheme();
  buildRaindrops();
  buildStars();
  renderWelcome();
  bindEvents();
  initVoice();
  checkHealth();
  initWeatherCard(); // auto-populate upper card on startup
  if (window.innerWidth > 600) DOM.chatInput.focus();
  console.info('[WeatherMind AI] Ready. Backend:', CONFIG.apiUrl);
}

document.addEventListener('DOMContentLoaded', init);

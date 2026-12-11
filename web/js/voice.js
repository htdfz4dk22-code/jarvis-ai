const SILENCE_FLUSH_MS = 1100;

export function createVoice({ onFinal, onInterim, onBargeIn, onLevel, onState }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const supported = !!SR && !!navigator.mediaDevices;

  let rec = null;
  let wantListening = false;
  let restartTimer = null;
  let flushTimer = null;
  let pending = '';
  let finalBuffer = '';

  /* ---------- audio analyser ---------- */
  let audioCtx = null;
  let analyser = null;
  let micLevel = 0;
  let voiceLevel = 0;

  async function initMic() {
    if (analyser) return true;
    if (!navigator.mediaDevices) return false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const src = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      src.connect(analyser);
      loop();
      return true;
    } catch {
      return false;
    }
  }

  const buf = new Uint8Array(1024);
  let loudFrames = 0;
  let speaking = false;

  function loop() {
    if (analyser) {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      micLevel = Math.min(1, Math.sqrt(sum / buf.length) * 4.2);

      if (speaking && micLevel > 0.22) {
        loudFrames += 1;
        if (loudFrames > 8) {
          loudFrames = 0;
          onBargeIn && onBargeIn();
        }
      } else {
        loudFrames = Math.max(0, loudFrames - 1);
      }
    }
    const out = speaking ? Math.max(micLevel, voiceLevel) : micLevel;
    onLevel && onLevel(out, 'mic');
    requestAnimationFrame(loop);
  }

  function fakeVoiceLevel() {
    if (!speaking) { voiceLevel = 0; return; }
    voiceLevel = 0.25 + Math.random() * 0.35;
    setTimeout(fakeVoiceLevel, 90);
  }

  /* ---------- STT ---------- */
  function buildRecognition(lang) {
    if (!SR) return null;
    const r = new SR();
    r.lang = lang || 'fr-FR';
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;

    r.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.isFinal) finalBuffer += res[0].transcript + ' ';
        else interim += res[0].transcript;
      }
      if (finalBuffer.trim()) {
        const text = finalBuffer.trim();
        finalBuffer = '';
        pending = '';
        clearTimeout(flushTimer);
        onFinal && onFinal(text);
      }
      if (interim.trim()) {
        pending = interim.trim();
        onInterim && onInterim(pending);
        clearTimeout(flushTimer);
        flushTimer = setTimeout(() => {
          if (pending) {
            const t = pending;
            pending = '';
            onFinal && onFinal(t);
          }
        }, SILENCE_FLUSH_MS);
      }
    };

    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        wantListening = false;
        onState && onState('error', 'micro refuse');
      }
      if (e.error === 'no-speech') return;
    };

    r.onend = () => {
      if (wantListening) {
        clearTimeout(restartTimer);
        restartTimer = setTimeout(() => {
          try { r.start(); } catch { /* deja demarre */ }
        }, 250);
      }
    };

    return r;
  }

  async function start(lang) {
    if (!supported) return false;
    const ok = await initMic();
    if (!ok) return false;
    if (!rec) rec = buildRecognition(lang);
    else rec.lang = lang || rec.lang;
    wantListening = true;
    try { rec.start(); } catch { /* deja actif */ }
    onState && onState('listening');
    return true;
  }

  function stop() {
    wantListening = false;
    clearTimeout(restartTimer);
    clearTimeout(flushTimer);
    if (rec) { try { rec.stop(); } catch { /* ignore */ } }
    onState && onState('idle');
  }

  /* ---------- TTS (navigateur) ---------- */
  let voiceName = '';
  let rate = 1;
  let pitch = 1;
  let volume = 1;
  let muted = false;
  let engine = 'browser';
  let currentAudio = null;
  let onDone = null;

  function configure(opts) {
    if (!opts) return;
    if (opts.name !== undefined) voiceName = opts.name;
    if (opts.rate !== undefined) rate = opts.rate;
    if (opts.pitch !== undefined) pitch = opts.pitch;
    if (opts.volume !== undefined) volume = opts.volume;
    if (opts.engine !== undefined) engine = opts.engine;
  }

  function pickVoice(lang) {
    const voices = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
    if (voiceName) {
      const exact = voices.find((v) => v.name === voiceName);
      if (exact) return exact;
    }
    const langKey = (lang || 'fr').slice(0, 2);
    const local = voices.filter((v) => v.lang.toLowerCase().startsWith(langKey));
    const good = local.find((v) => /amelie|thomas|audrey|aurelie|google/i.test(v.name)) || local[0];
    return good || voices[0] || null;
  }

  function splitChunks(text, max = 220) {
    const clean = String(text).replace(/[*_#>`]/g, '').replace(/\s+/g, ' ').trim();
    const parts = [];
    let rest = clean;
    while (rest.length > max) {
      let cut = rest.lastIndexOf('. ', max);
      if (cut < 60) cut = rest.lastIndexOf(' ', max);
      if (cut < 40) cut = max;
      parts.push(rest.slice(0, cut + 1).trim());
      rest = rest.slice(cut + 1).trim();
    }
    if (rest) parts.push(rest);
    return parts;
  }

  function speakBrowser(text, lang) {
    if (!window.speechSynthesis) return Promise.resolve();
    return new Promise((resolve) => {
      const chunks = splitChunks(text);
      if (!chunks.length) return resolve();
      const queue = chunks.slice();
      const next = () => {
        const chunk = queue.shift();
        if (!chunk) { resolve(); return; }
        const u = new SpeechSynthesisUtterance(chunk);
        const v = pickVoice(lang);
        if (v) u.voice = v;
        u.lang = lang || 'fr-FR';
        u.rate = rate;
        u.pitch = pitch;
        u.volume = volume;
        u.onend = next;
        u.onerror = next;
        window.speechSynthesis.speak(u);
      };
      next();
    });
  }

  async function speak(text, lang) {
    if (muted || !text) return;
    cancel();
    speaking = true;
    fakeVoiceLevel();
    onState && onState('speaking');
    try {
      if (engine === 'say') {
        const res = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: text.slice(0, 3500), voice: voiceName || undefined, rate }),
        });
        const data = await res.json();
        if (data.url) {
          await new Promise((resolve) => {
            currentAudio = new Audio(data.url);
            currentAudio.volume = volume;
            currentAudio.onended = resolve;
            currentAudio.onerror = resolve;
            currentAudio.play().catch(resolve);
          });
        } else {
          await speakBrowser(text, lang);
        }
      } else {
        await speakBrowser(text, lang);
      }
    } finally {
      speaking = false;
      voiceLevel = 0;
      currentAudio = null;
      onState && onState('idle');
      onDone && onDone();
    }
  }

  function cancel() {
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    if (currentAudio) {
      try { currentAudio.pause(); } catch { /* ignore */ }
      currentAudio = null;
    }
    speaking = false;
    voiceLevel = 0;
    onState && onState('idle');
  }

  return {
    supported,
    start,
    stop,
    speak,
    cancel,
    configure,
    setMuted(v) { muted = !!v; if (muted) cancel(); },
    get muted() { return muted; },
    get listening() { return wantListening; },
    get speakingNow() { return speaking; },
    lang: 'fr-FR',
  };
}

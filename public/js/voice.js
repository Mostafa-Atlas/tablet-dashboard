(() => {
  const card = document.getElementById('voice-card');
  const status = document.getElementById('voice-status');
  const open = document.getElementById('voice-open');
  const wake = document.getElementById('voice-wake');
  const tab = document.getElementById('chatgpt-tab');
  const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const fullyAvailable = typeof window.fully?.startApplication === 'function';
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const nativeWake = Recognition && 'processLocally' in Recognition.prototype && typeof Recognition.available === 'function';
  const supportedWake = window.isSecureContext && (nativeWake || (OfflineWake.supported && navigator.mediaDevices?.getUserMedia));
  const language = { langs: ['en-US'], processLocally: true };
  let androidPort, recognition, offline, retry, launchTimer;
  let wakeAttempt = 0, wakeState = 'idle';
  const hasLauncher = () => !!androidPort || fullyAvailable;

  function show(message) {
    card.dataset.state = wakeState;
    tab.dataset.wake = wakeState;
    if (wakeState === 'armed') tab.setAttribute('aria-label', 'ChatGPT, wake phrase enabled');
    else tab.removeAttribute('aria-label');
    status.textContent = message || (appleMobile
      ? 'Use the Dashboard Voice shortcut. Vocal Shortcuts can start it hands-free.'
      : supportedWake ? 'Open ChatGPT or enable “ChatGPT” as your wake phrase.'
        : 'Open ChatGPT and select Voice. Wake detection needs HTTPS and microphone access.');
    wake.hidden = !supportedWake;
    wake.textContent = wakeState === 'loading' ? 'Cancel wake setup' : wakeState === 'armed' ? 'Disable wake phrase' : 'Enable wake phrase';
    wake.setAttribute('aria-pressed', String(wakeState === 'armed'));
    open.textContent = appleMobile && !hasLauncher() ? 'Start voice shortcut' : 'Open ChatGPT';
  }

  function stopWake() {
    wakeAttempt++;
    wakeState = 'idle';
    clearTimeout(retry);
    const current = recognition;
    recognition = null;
    current?.abort();
    offline?.close();
    offline = null;
  }

  function launchChatGPT() {
    if (!hasLauncher() || launchTimer) return;
    stopWake();
    show('Opening ChatGPT… Ask your question when Voice is listening.');
    launchTimer = setTimeout(() => {
      launchTimer = null;
      show('Open Voice inside ChatGPT if it hasn’t started.');
    }, 3500);
    try {
      if (androidPort) androidPort.postMessage('open-chatgpt');
      else window.fully.startApplication('com.openai.chatgpt');
    } catch {
      clearTimeout(launchTimer);
      launchTimer = null;
      show('Could not open ChatGPT. Check that it is installed.');
    }
  }

  function onTranscript(text) {
    const phrase = /^(?:(hey)[\s,]+)?chat\s*(?:g\s*p\s*t|gee\s+pee\s+tea)\b(.*)$/i.exec(text.trim());
    if (!phrase || (!phrase[1] && !/^[\s,.!?]*$/.test(phrase[2]))) return false;
    stopWake();
    show(hasLauncher() ? 'Opening ChatGPT Voice…' : 'ChatGPT tab opened. Select Open ChatGPT to start Voice.');
    DisplayTabs.select('chatgpt').then(selected => {
      if (selected && !document.hidden && hasLauncher()) launchChatGPT();
    });
    return true;
  }

  function wakeFailed(error) {
    stopWake();
    show(error === 'not-allowed' || error?.name === 'NotAllowedError'
      ? 'Allow microphone access to enable the wake phrase.'
      : 'Wake detection stopped. Try enabling it again.');
  }

  function listenLocally() {
    if (wakeState === 'idle' || document.hidden) return;
    const armed = () => {
      wakeState = 'armed';
      show('Listening on this tablet for “ChatGPT” or “Hey ChatGPT”.');
    };
    if (offline) {
      const current = offline;
      current.listen(onTranscript, wakeFailed).then(active => {
        if (active && offline === current) armed();
      }).catch(error => { if (offline === current) wakeFailed(error); });
      return;
    }
    try {
      const current = recognition = new Recognition();
      current.lang = 'en-US';
      current.processLocally = true;
      current.continuous = true;
      current.onstart = () => { if (recognition === current) armed(); };
      current.onresult = event => {
        if (recognition !== current) return;
        for (let i = event.resultIndex; i < event.results.length; i++) {
          if (event.results[i].isFinal && onTranscript(event.results[i][0].transcript)) return;
        }
      };
      current.onend = () => {
        if (recognition !== current) return;
        recognition = null;
        retry = setTimeout(listenLocally, 350);
      };
      current.onerror = event => {
        if (recognition === current && !['no-speech', 'aborted'].includes(event.error)) wakeFailed(event.error);
      };
      current.start();
    } catch (error) { wakeFailed(error); }
  }

  async function enableWake() {
    if (!supportedWake || launchTimer || document.hidden) return;
    const attempt = ++wakeAttempt;
    wakeState = 'loading';
    show('Preparing the English wake phrase…');
    try {
      let nativeReady = false;
      if (nativeWake) {
        const availability = await Recognition.available(language).catch(() => 'unavailable');
        if (attempt !== wakeAttempt) return;
        nativeReady = availability === 'available' || (['downloadable', 'downloading'].includes(availability) &&
          typeof Recognition.install === 'function' && await Recognition.install(language).catch(() => false));
      }
      if (attempt !== wakeAttempt) return;
      if (!nativeReady) {
        if (!OfflineWake.supported || !navigator.mediaDevices?.getUserMedia) throw new Error('Offline recognition unavailable');
        show('Loading the offline wake model. The first download is about 41 MB.');
        offline = OfflineWake.prepare();
        await offline.ready;
      }
      if (attempt === wakeAttempt) listenLocally();
    } catch (error) {
      if (attempt === wakeAttempt) wakeFailed(error);
    }
  }

  open.onclick = event => {
    if (!hasLauncher()) { stopWake(); show(); return; }
    event.preventDefault();
    launchChatGPT();
  };
  if (appleMobile) {
    open.href = 'shortcuts://run-shortcut?name=Dashboard%20Voice';
    open.removeAttribute('target');
  }
  wake.onclick = () => {
    if (wakeState === 'idle') return enableWake();
    stopWake();
    show();
  };
  window.addEventListener('message', event => {
    if (event.data !== 'tablet-dashboard-voice' || !event.ports[0] || (event.source && event.source !== window)) return;
    androidPort?.close();
    androidPort = event.ports[0];
    androidPort.onmessage = ({ data }) => {
      if (data === 'visual-unavailable') { DashboardVisuals.showShareError(); return; }
      if (typeof data === 'string' && data.startsWith('visual:')) { DashboardVisuals.showShared(data.slice(7)); return; }
      if (data === 'response-unavailable') { DashboardResponse.showShared(null); return; }
      if (typeof data === 'string' && data.startsWith('response:')) { DashboardResponse.showShared(data.slice(9)); return; }
      if (data !== 'opened' && data !== 'unavailable') return;
      clearTimeout(launchTimer);
      launchTimer = null;
      show(data === 'opened' ? 'When you return, enable the wake phrase for another conversation.' : 'Install the official ChatGPT app, then try again.');
    };
    androidPort.postMessage('ready');
    show();
  });
  function pauseForHandoff() {
    if (wakeState === 'idle' && !launchTimer) return;
    const leavingForChatGPT = !!launchTimer;
    clearTimeout(launchTimer);
    launchTimer = null;
    stopWake();
    show(leavingForChatGPT ? 'When you return, enable the wake phrase for another conversation.' : undefined);
  }
  window.addEventListener('pagehide', pauseForHandoff);
  window.addEventListener('tablet-dashboard-hidden', pauseForHandoff);
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseForHandoff(); });
  show();
})();

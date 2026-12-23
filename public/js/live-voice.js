'use strict';

const DriftServerVoice = (() => {
  const api = '/live-voice';
  const sampleRate = 48000;
  const frameBytes = 3840;
  const maxPlaybackFrames = 5 * 25;
  const maxReplayFrames = 90 * 25;
  const replayButton = $('#voice-replay');
  const testSpeakersButton = $('#voice-test-speakers');
  const outputStatus = $('#voice-output-status');
  let enabled = false;
  let armedAudio;
  let voice;
  let lastAudio;
  let replay;
  let linkOpen = false;
  let refreshButtons = () => {};

  function primeAudio() {
    if (!enabled || voice || !window.isSecureContext || !window.AudioContext) return;
    if (!armedAudio || armedAudio.state === 'closed') {
      try { armedAudio = new AudioContext({ sampleRate }); } catch { return; }
    }
    armedAudio.resume().catch(() => {});
  }

  async function linkAccount(report) {
    if (linkOpen || !await authorize()) return;
    linkOpen = true;
    modal('Link ChatGPT on Latitude', '<p class="body-copy">Requesting an OpenAI sign-in code…</p>', 'Close',
      () => $('#modal').close());
    const dialog = $('#modal');
    let closed = false;
    let timer;
    let pending = false;
    dialog.addEventListener('close', () => {
      linkOpen = false;
      closed = true;
      clearTimeout(timer);
      if (pending) DriftBackend.request(api + '/link', 'DELETE').catch(() => {});
    }, { once: true });
    try {
      const result = await DriftBackend.request(api + '/link', 'POST', {});
      if (closed) {
        if (result.state === 'pending') DriftBackend.request(api + '/link', 'DELETE').catch(() => {});
        return;
      }
      if (result.state === 'linked') {
        dialog.close();
        report('ChatGPT is linked on Latitude. Select Start voice to talk.');
        return;
      }
      pending = true;
      $('#modal-body').innerHTML = '<p class="body-copy">Enter this code on the OpenAI page, then sign in with your ChatGPT account.</p>' +
        '<p class="detail-date"><strong>' + esc(result.code) + '</strong></p>' +
        '<a class="btn" target="_blank" rel="noopener noreferrer" href="' + esc(result.url) + '">Open ChatGPT sign-in</a>' +
        '<p id="voice-link-status" class="small" role="status"></p>';
      async function poll() {
        if (closed) return;
        try {
          const { state } = await DriftBackend.request(api + '/link-status', 'POST', {});
          if (closed) return;
          if (state === 'linked') {
            pending = false;
            dialog.close();
            report('ChatGPT is linked on Latitude. Select Start voice to talk.');
            return;
          }
          if (state === 'pending') { timer = setTimeout(poll, 2500); return; }
          pending = false;
          $('#voice-link-status').textContent = 'Sign-in ended. Close this window and start voice to try again.';
        } catch (error) {
          if (!closed) $('#voice-link-status').textContent = error.message;
        }
      }
      timer = setTimeout(poll, 1800);
    } catch (error) {
      if (!closed) $('#modal-body').textContent = error.message;
    }
  }

  function disarmAudio() {
    if (!armedAudio) return;
    armedAudio.close().catch(() => {});
    armedAudio = null;
  }

  function keepReplyAudio(session, frame) {
    if (frame.byteLength !== frameBytes || session.frames.length === maxReplayFrames) return;
    const samples = new Int16Array(frame);
    const audible = samples.some((sample, index) => index % 16 === 0 && Math.abs(sample) > 180);
    if (!audible && !session.spokenFrames) return;
    session.frames.push(frame.slice(0));
    if (audible) session.spokenFrames = session.frames.length;
    return audible;
  }

  function showOutputStatus(message) {
    if (outputStatus.textContent === message) return;
    outputStatus.hidden = !message;
    outputStatus.textContent = message;
  }

  function showReplyOutput(session) {
    if (voice !== session || !session.spokenFrames || session.speechUnavailable) return;
    showOutputStatus(session.audio.state === 'running'
      ? 'ChatGPT audio reached this browser.'
      : 'ChatGPT audio arrived. Select Test speakers to resume browser audio.');
  }

  testSpeakersButton.onclick = async () => {
    testSpeakersButton.disabled = true;
    const activeAudio = voice?.audio;
    let audio, timer, level;
    let timedOut = false;
    try {
      audio = activeAudio || new AudioContext({ sampleRate });
      const tone = async () => {
        await audio.resume();
        if (timedOut) return;
        const oscillator = audio.createOscillator();
        level = audio.createGain();
        const start = audio.currentTime;
        oscillator.frequency.value = 600;
        level.gain.setValueAtTime(0, start);
        level.gain.linearRampToValueAtTime(0.18, start + 0.02);
        level.gain.setValueAtTime(0.18, start + 0.26);
        level.gain.linearRampToValueAtTime(0, start + 0.3);
        oscillator.connect(level).connect(audio.destination);
        const ended = new Promise(resolve => oscillator.addEventListener('ended', resolve, { once: true }));
        oscillator.start(start);
        oscillator.stop(start + 0.3);
        await ended;
      };
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new Error('Speaker test timed out'));
        }, 2000);
      });
      await Promise.race([tone(), timeout]);
      showOutputStatus('Test tone played in the browser. If you heard nothing, check this tab’s sound and your device’s audio output.');
    } catch {
      showOutputStatus('The browser could not play the test tone. Check that sound is enabled for Drift.');
    } finally {
      clearTimeout(timer);
      level?.disconnect();
      if (audio && !activeAudio) audio.close().catch(() => {});
      testSpeakersButton.disabled = false;
    }
  };

  function stopReplay() {
    if (replay) {
      const { player, url } = replay;
      replay = null;
      player.pause();
      player.removeAttribute('src');
      URL.revokeObjectURL(url);
    }
    replayButton.textContent = 'Play reply';
  }

  replayButton.onclick = () => {
    if (replay) return stopReplay();
    if (!lastAudio || voice) return;
    const { frames, report } = lastAudio;
    const length = frames.length * frameBytes;
    const header = new Uint8Array(44);
    header.set(new TextEncoder().encode('RIFF'), 0);
    header.set(new TextEncoder().encode('WAVEfmt '), 8);
    header.set(new TextEncoder().encode('data'), 36);
    const wav = new DataView(header.buffer);
    wav.setUint32(4, length + 36, true);
    wav.setUint32(16, 16, true);
    wav.setUint16(20, 1, true);
    wav.setUint16(22, 1, true);
    wav.setUint32(24, sampleRate, true);
    wav.setUint32(28, sampleRate * 2, true);
    wav.setUint16(32, 2, true);
    wav.setUint16(34, 16, true);
    wav.setUint32(40, length, true);
    const url = URL.createObjectURL(new Blob([header, ...frames], { type: 'audio/wav' }));
    const player = new Audio(url);
    replay = { player, url };
    replayButton.textContent = 'Stop replay';
    player.addEventListener('ended', () => { if (replay?.player === player) stopReplay(); });
    player.play().catch(() => {
      if (replay?.player !== player) return;
      stopReplay();
      report('Reply audio could not play. Check that sound is enabled for Drift.');
    });
  };

  function stop(message = 'Voice ended.') {
    const session = voice;
    if (!session) return;
    voice = null;
    session.art?.stop();
    clearTimeout(session.deadline);
    session.stream?.getTracks().forEach(track => track.stop());
    session.source?.disconnect();
    session.node?.disconnect();
    session.audio.close().catch(() => {});
    if (session.socket && session.socket.readyState < WebSocket.CLOSING) session.socket.close();
    if (session.spokenFrames && !session.speechUnavailable) {
      session.frames.length = session.spokenFrames;
      lastAudio = { frames: session.frames, report: session.report };
      replayButton.hidden = false;
    } else {
      showOutputStatus('');
      if (session.replyReceived && message === 'Voice ended.') {
        message = 'Reply received as text. No voice audio came back from ChatGPT.';
      }
    }
    session.report(message);
    refreshButtons();
  }

  function finish() {
    const session = voice;
    if (!session) return;
    if (!session.ready || session.finishing || session.socket?.readyState !== WebSocket.OPEN) return stop();
    session.finishing = true;
    session.art?.event('finish');
    if (session.audio.state !== 'running') session.audio.resume().catch(() => {});
    session.stream?.getTracks().forEach(track => track.stop());
    session.source?.disconnect();
    session.report('Microphone off. Finishing your reply…');
    refreshButtons();
    session.socket.send('finish');
    session.deadline = setTimeout(() => {
      if (voice === session) stop('Voice ended before ChatGPT finished replying.');
    }, 58000);
  }

  async function start(report) {
    if (voice) return;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
      report('Open Drift over HTTPS to use the microphone.');
      return;
    }
    primeAudio();
    if (!armedAudio) { report('Audio is unavailable in this browser.'); return; }
    if (!await authorize()) { disarmAudio(); report('Sign in to Drift admin, then select Start voice.'); return; }
    if (!armedAudio || voice) return;
    stopReplay();
    replayButton.hidden = true;
    showOutputStatus('');
    lastAudio = null;
    const current = voice = { audio: armedAudio, report, ready: false, frames: [], spokenFrames: 0 };
    if (typeof createDriftVoiceTurn === 'function') current.art = createDriftVoiceTurn();
    armedAudio = null;
    current.audio.addEventListener('statechange', () => showReplyOutput(current));
    current.deadline = setTimeout(() => { if (voice === current) stop('Voice setup timed out. Select Start voice to retry.'); }, 52000);
    report('Connecting to ChatGPT on Latitude…');
    refreshButtons();
    try {
      await current.audio.resume();
      await current.audio.audioWorklet.addModule('/js/live-voice-worklet.js');
      if (voice !== current) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (voice !== current) { stream.getTracks().forEach(track => track.stop()); return; }
      current.stream = stream;
      const { ticket } = await DriftBackend.request(api + '/ticket', 'POST', {});
      if (voice !== current) return;
      const endpoint = new URL('/api/live-voice/connect', location.href);
      endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      endpoint.searchParams.set('ticket', ticket);
      const socket = current.socket = new WebSocket(endpoint);
      socket.binaryType = 'arraybuffer';
      const node = current.node = new AudioWorkletNode(current.audio, 'voice-duplex', {
        outputChannelCount: [1], processorOptions: { maxPlaybackFrames, driftVoiceLevels: Boolean(current.art) }
      });
      node.onprocessorerror = () => {
        if (voice === current) stop('The browser audio connection stopped. Select Start voice to reconnect.');
      };
      current.source = current.audio.createMediaStreamSource(stream);
      current.source.connect(node);
      node.connect(current.audio.destination);
      node.port.onmessage = ({ data }) => {
        if (data?.type === 'drift-play-level') {
          if (voice === current) current.art?.playback(data.rms);
          return;
        }
        if (current.ready && !current.finishing && voice === current && socket.readyState === WebSocket.OPEN && socket.bufferedAmount < frameBytes * 10) {
          socket.send(data);
          current.art?.microphone(data);
        }
      };
      socket.onmessage = ({ data }) => {
        if (voice !== current) return;
        if (data instanceof ArrayBuffer) {
          const firstAudio = !current.spokenFrames;
          if (keepReplyAudio(current, data) && firstAudio) showReplyOutput(current);
          node.port.postMessage(data, [data]);
          return;
        }
        let event;
        try { event = JSON.parse(data); } catch { return; }
        current.art?.event(event.type);
        if (event.type === 'ready') {
          current.ready = true;
          clearTimeout(current.deadline);
          report('Listening. Speak when you’re ready.');
        }
        if (event.type === 'input' && !current.finishing) {
          current.frames.length = 0;
          current.spokenFrames = 0;
          current.replyReceived = false;
          current.speechUnavailable = false;
          showOutputStatus('');
          report('Microphone audio is reaching Latitude.');
        }
        if (event.type === 'heard' && !current.finishing) report('ChatGPT heard your speech.');
        if (event.type === 'lookup') report(current.finishing ? 'Microphone off. ChatGPT is checking your request…' : 'ChatGPT is checking your request…');
        if (event.type === 'speechUnavailable') {
          current.speechUnavailable = true;
          showOutputStatus('');
          report('The lookup result is in the Response panel. Voice playback was unavailable.');
        }
        if (event.type === 'reply') {
          DashboardResponse.showLive(event.text);
          if (!event.partial) {
            current.replyReceived = true;
            if (!current.spokenFrames && !current.speechUnavailable) showOutputStatus('Waiting for ChatGPT audio…');
            if (!current.finishing) report('Reply received. You can keep talking.');
          }
        }
        if (event.type === 'image') DashboardVisuals.showLiveImage(event.data, event.mime);
        if (event.type === 'error' || event.type === 'ended') stop(event.message);
        if (event.type === 'linkRequired') {
          stop('Link your ChatGPT account to use voice.');
          linkAccount(report);
        }
      };
      socket.onclose = () => { if (voice === current) stop('Voice connection ended. Select Start voice to reconnect.'); };
      socket.onerror = () => { if (voice === current) stop('Could not connect to Latitude voice over this address.'); };
    } catch (error) {
      if (voice === current) stop(error.name === 'NotAllowedError' ? 'Allow microphone access and try again.' : error.message || 'Voice could not start.');
    }
  }

  function checkAvailability(update) {
    refreshButtons = update;
    DriftBackend.request(api).then(config => {
      enabled = config.enabled === true;
      if (enabled) {
        testSpeakersButton.hidden = !window.isSecureContext || !window.AudioContext;
        update();
        repaint();
      }
    }).catch(() => {});
  }

  window.addEventListener('pagehide', () => { disarmAudio(); stop(); stopReplay(); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      if (voice && voice.audio.state !== 'running') voice.audio.resume().catch(() => {});
      return;
    }
    disarmAudio();
    if (voice && !voice.finishing) finish();
  });

  function buttonLabel() {
    if (voice?.finishing) return 'Cancel voice';
    return voice ? 'End voice' : 'Start voice';
  }

  return { enabled: () => enabled, active: () => Boolean(voice), primeAudio, disarmAudio, start, finish, buttonLabel, checkAvailability };
})();

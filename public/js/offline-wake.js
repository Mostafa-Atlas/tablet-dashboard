const OfflineWake = (() => {
  // A pinned English model, loaded as data and cached by the Vosk worker in IndexedDB.
  const modelUrl = new URL('/voice-assets/wake-en-us-0.15.tar.gz', location.origin).href;
  const grammar = JSON.stringify(['chat g p t', 'chat gee pee tea', 'hey chat g p t', 'hey chat gee pee tea', '[unk]']);

  function loadLibrary() {
    if (window.Vosk) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/voice-assets/vosk.js';
      script.onload = () => { script.remove(); resolve(); };
      script.onerror = () => { script.remove(); reject(new Error('Could not load the wake recognizer.')); };
      document.head.append(script);
    });
  }

  function prepare() {
    const context = new AudioContext();
    const controller = new AbortController();
    let model, capture;
    const loadModel = async () => {
      await loadLibrary();
      if (controller.signal.aborted) return;
      model = new window.Vosk.Model(modelUrl, -2);
      await new Promise((resolve, reject) => {
        const finish = error => {
          clearTimeout(timer);
          controller.signal.removeEventListener('abort', abort);
          if (error) reject(error); else resolve();
        };
        const abort = () => finish(new Error('Wake recognition canceled.'));
        const fail = () => finish(new Error('Could not load the English wake model.'));
        const timer = setTimeout(fail, 120_000);
        controller.signal.addEventListener('abort', abort, { once: true });
        model.on('load', event => { if (event.result) finish(); else fail(); });
        model.on('error', fail);
      });
      model.on('error', () => capture?.onEnd());
    };
    const ready = Promise.all([context.resume(), context.audioWorklet.addModule('/js/wake-worklet.js'), loadModel()]);

    function pause() {
      const current = capture;
      capture = null;
      current?.source?.disconnect();
      if (current?.node) { current.node.port.close(); current.node.disconnect(); }
      current?.recognizer?.remove();
      current?.stream?.getTracks().forEach(track => track.stop());
    }

    async function listen(onResult, onEnd) {
      if (capture || controller.signal.aborted) return;
      const current = { onEnd };
      capture = current;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
        if (capture !== current) { stream.getTracks().forEach(track => track.stop()); return; }
        current.stream = stream;
        for (const track of stream.getAudioTracks()) track.onended = () => { if (capture === current) onEnd(); };
        const recognizer = current.recognizer = new model.KaldiRecognizer(context.sampleRate, grammar);
        recognizer.on('result', event => { if (capture === current) onResult(event.result.text); });
        const node = current.node = new AudioWorkletNode(context, 'dashboard-wake-input', { channelCount: 1 });
        node.onprocessorerror = () => { if (capture === current) onEnd(); };
        node.port.onmessage = event => { if (capture === current) recognizer.acceptWaveformFloat(event.data, context.sampleRate); };
        current.source = context.createMediaStreamSource(stream);
        current.source.connect(node);
        node.connect(context.destination);
        return true;
      } catch (error) {
        if (capture !== current) return;
        pause();
        throw error;
      }
    }

    return {
      ready, listen, pause,
      close() { controller.abort(); pause(); model?.terminate(); context.close().catch(() => {}); }
    };
  }

  return { prepare, supported: typeof AudioContext === 'function' && typeof AudioWorkletNode === 'function' && typeof WebAssembly === 'object' };
})();

const { readFile } = require('node:fs/promises');
const path = require('node:path');

const frameBytes = 3840;

async function startVoiceMedia({ browserPath, sandboxPath, sendAudio, ended, signal }) {
  const { chromium } = require('playwright-core');
  const worklet = await readFile(path.join(__dirname, '../public/js/live-voice-worklet.js'), 'utf8');
  const browser = await chromium.launch({
    executablePath: browserPath,
    chromiumSandbox: true,
    ignoreDefaultArgs: ['--mute-audio'],
    env: { ...process.env, ...(sandboxPath ? { CHROME_DEVEL_SANDBOX: sandboxPath } : {}) },
    args: ['--autoplay-policy=no-user-gesture-required'],
    timeout: 15000
  });
  const abort = () => { browser.close().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    browser.on('disconnected', ended);
    const page = await browser.newPage();
    await page.route('**/*', route => {
      if (route.request().url() === 'http://localhost/drift-audio' && route.request().isNavigationRequest()) {
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Drift audio relay</title>' });
      }
      return route.abort();
    });
    await page.exposeFunction('relayVoiceAudio', value => {
      if (typeof value !== 'string' || value.length !== frameBytes / 3 * 4) return;
      const frame = Buffer.from(value, 'base64');
      if (frame.length === frameBytes) sendAudio(frame);
    });
    await page.exposeFunction('relayVoiceEnded', ended);
    await page.goto('http://localhost/drift-audio', { timeout: 10000 });
    const offer = await page.evaluate(async worklet => {
      const context = new AudioContext({ sampleRate: 48000 });
      await context.resume();
      const url = URL.createObjectURL(new Blob([worklet], { type: 'text/javascript' }));
      try { await context.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
      const output = context.createMediaStreamDestination();
      const playback = new AudioWorkletNode(context, 'voice-duplex', {
        numberOfInputs: 0, outputChannelCount: [1], processorOptions: { capture: false }
      });
      playback.connect(output);
      window.voiceInput = frames => {
        for (const frame of frames) {
          const bytes = Uint8Array.from(atob(frame), c => c.charCodeAt(0));
          playback.port.postMessage(bytes.buffer, [bytes.buffer]);
        }
      };
      const peer = window.voicePeer = new RTCPeerConnection();
      peer.addTrack(output.stream.getAudioTracks()[0], output.stream);
      peer.onconnectionstatechange = () => {
        if (['failed', 'closed'].includes(peer.connectionState)) window.relayVoiceEnded();
      };
      peer.ontrack = ({ track }) => {
        const stream = new MediaStream([track]);
        const player = new Audio();
        player.muted = true;
        player.srcObject = stream;
        document.body.append(player);
        // Keep Chromium's received WebRTC track playing into the audio graph.
        player.play().catch(() => {});
        const input = context.createMediaStreamSource(stream);
        const recorder = new AudioWorkletNode(context, 'voice-duplex', { outputChannelCount: [1] });
        input.connect(recorder);
        recorder.connect(context.destination);
        recorder.port.onmessage = ({ data }) => {
          const bytes = new Uint8Array(data);
          window.relayVoiceAudio(btoa(String.fromCharCode(...bytes))).catch(() => {});
        };
        track.onended = () => window.relayVoiceEnded();
      };
      await peer.setLocalDescription(await peer.createOffer());
      return peer.localDescription.sdp;
    }, worklet);

    const queue = [];
    let writing = false;
    async function flush() {
      writing = true;
      try {
        while (queue.length && !signal.aborted) {
          const frames = queue.splice(0).map(frame => frame.toString('base64'));
          await page.evaluate(frames => window.voiceInput(frames), frames);
        }
      } catch { ended(); }
      finally { writing = false; }
    }
    return {
      offer,
      async connect(sdp) {
        await page.evaluate(sdp => voicePeer.setRemoteDescription({ type: 'answer', sdp }), sdp);
        await page.waitForFunction(() => voicePeer.connectionState === 'connected', null, { timeout: 18000 });
      },
      input(frame) {
        if (signal.aborted) return;
        if (queue.length >= 8) queue.shift();
        queue.push(frame);
        if (!writing) flush();
      },
      close: abort
    };
  } catch (error) {
    abort();
    throw error;
  }
}

module.exports = { startVoiceMedia, frameBytes };

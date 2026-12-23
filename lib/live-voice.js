const { randomBytes } = require('node:crypto');
const { mkdir } = require('node:fs/promises');
const path = require('node:path');
const { WebSocketServer, WebSocket } = require('ws');
const { ChatGPTAppServer } = require('./chatgpt-app-server');
const { startVoiceMedia, frameBytes } = require('./voice-media');

const prefix = '/api/live-voice';
const socketRoute = prefix + '/connect';
const localhost = new Set(['localhost', '127.0.0.1', '[::1]']);
const finishLimitMs = 24000;
const lookupFinishLimitMs = 55000;
const playbackTailMs = 1500;
const lookupPlaybackTailMs = 4000;
const lookupSpeechQuietMs = 1200;
const followupSpeechFrames = 3;

function hasAudioSignal(frame) {
  for (let offset = 0; offset + 1 < frame.length; offset += 8) {
    if (Math.abs(frame.readInt16LE(offset)) > 384) return true;
  }
  return false;
}

function sameSecureOrigin(req) {
  try {
    const origin = new URL(req.headers.origin);
    return origin.host === req.headers.host && (origin.protocol === 'https:' || localhost.has(origin.hostname));
  } catch { return false; }
}

function imageFromItem(item) {
  const payload = item?.type === 'image_generation_call' && item.result;
  if (typeof payload !== 'string' || payload.length > 6 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return null;
  const bytes = Buffer.from(payload, 'base64');
  if (!bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return null;
  return payload;
}

function createLiveVoice({ app, dataDir, validToken, options, createApp, createMedia = startVoiceMedia }) {
  const enabled = Boolean(options?.binary && options?.browserPath);
  app.get(prefix, (req, res) => res.json({ enabled }));
  if (!enabled) return { attach() {}, close() {} };

  const profile = options.profile || path.join(dataDir, 'chatgpt-voice');
  const cwd = path.join(dataDir, 'voice-session');
  const tickets = new Map();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8192, perMessageDeflate: false });
  let active;
  let linking;
  let lastLink;
  const admin = (req, res, next) => {
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization || '')?.[1];
    if (!validToken(token)) return res.status(401).json({ error: 'Sign in to Drift admin to use server voice.' });
    if (!sameSecureOrigin(req)) return res.status(403).json({ error: 'Open Drift over private HTTPS to use server voice.' });
    res.set('Cache-Control', 'no-store');
    req.voiceAdmin = token;
    next();
  };

  async function newApp() {
    await mkdir(profile, { recursive: true, mode: 0o700 });
    await mkdir(cwd, { recursive: true, mode: 0o700 });
    const worker = createApp ? createApp(profile, cwd) : new ChatGPTAppServer(options.binary, profile, cwd);
    try {
      await worker.initialize();
      return worker;
    } catch (error) {
      worker.close();
      throw error;
    }
  }

  function finishLink(job, state) {
    if (linking !== job) return;
    linking = null;
    clearTimeout(job.timeout);
    job.worker?.close();
    lastLink = { token: job.token, state };
  }

  app.post(prefix + '/link', admin, async (req, res) => {
    if (active) return res.status(409).json({ error: 'End the voice conversation before linking an account.' });
    if (linking) {
      if (linking.token === req.voiceAdmin && linking.device) return res.json(linking.device);
      return res.status(409).json({ error: 'A ChatGPT sign-in is already in progress.' });
    }
    const job = linking = { token: req.voiceAdmin };
    job.timeout = setTimeout(() => finishLink(job, 'expired'), 10 * 60000);
    job.timeout.unref();
    try {
      const worker = await newApp();
      if (linking !== job) { worker.close(); return res.status(409).json({ error: 'Sign-in was cancelled.' }); }
      job.worker = worker;
      if (await worker.signedIn()) {
        finishLink(job, 'linked');
        return res.json({ state: 'linked' });
      }
      worker.once('closed', () => finishLink(job, 'failed'));
      worker.on('notification', (method, params) => {
        if (method === 'account/login/completed') finishLink(job, params?.success ? 'linked' : 'failed');
      });
      const login = await worker.request('account/login/start', { type: 'chatgptDeviceCode' });
      const url = new URL(login.verificationUrl);
      if (url.protocol !== 'https:' || url.hostname !== 'auth.openai.com' || url.username || url.password ||
        !/^[a-z0-9-]{4,32}$/i.test(login.userCode)) throw new Error('Invalid sign-in response');
      job.device = { state: 'pending', url: url.href, code: login.userCode };
      res.json(job.device);
    } catch {
      finishLink(job, 'failed');
      res.status(502).json({ error: 'Could not start ChatGPT sign-in on Latitude. Check that device code sign-in is enabled for your account.' });
    }
  });

  app.post(prefix + '/link-status', admin, (req, res) => {
    if (linking?.token === req.voiceAdmin) return res.json({ state: 'pending' });
    res.json({ state: lastLink?.token === req.voiceAdmin ? lastLink.state : 'idle' });
  });
  app.delete(prefix + '/link', admin, (req, res) => {
    if (linking?.token === req.voiceAdmin) finishLink(linking, 'cancelled');
    res.json({ ok: true });
  });

  app.post(prefix + '/ticket', admin, (req, res) => {
    if (active || linking) return res.status(409).json({ error: 'Another voice session or account sign-in is active.' });
    const now = Date.now();
    for (const [key, value] of tickets) if (value.expires <= now || value.token === req.voiceAdmin) tickets.delete(key);
    if (tickets.size >= 16) return res.status(429).json({ error: 'Try again in a moment.' });
    const ticket = randomBytes(24).toString('base64url');
    tickets.set(ticket, { token: req.voiceAdmin, expires: now + 30000 });
    res.json({ ticket });
  });

  async function conversation(socket, token) {
    const state = active = { socket };
    const abort = new AbortController();
    let worker, media, threadId, timer, heartbeat, finishTimer, playbackTimer, speechTimer;
    let online = false;
    let alive = true;
    let finishing = false;
    let awaitingReply = false;
    let microphoneSignal = false;
    let replyReceived = false;
    let lookup;
    let speakingLookup = null;
    let lookupReplyShown = false;
    let followupFrames = 0;
    let followupConfirmed = false;
    let followupAudio = false;
    let assistant = '';
    let received = 0;
    let intervalStart = Date.now();
    const tell = (type, extra = {}) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type, ...extra }));
    };
    const stop = (message, type = 'error') => {
      if (abort.signal.aborted) return;
      abort.abort();
      if (message) tell(type, { message });
      clearTimeout(timer);
      clearInterval(heartbeat);
      clearTimeout(finishTimer);
      clearTimeout(playbackTimer);
      clearTimeout(speechTimer);
      online = false;
      if (socket.readyState === WebSocket.OPEN) socket.close();
      media?.close();
      if (worker && threadId) worker.request('thread/realtime/stop', { threadId }, 1500).catch(() => {}).finally(() => worker.close());
      else worker?.close();
      if (active === state) active = null;
    };
    function afterPlayback() {
      if (!finishing || awaitingReply) return;
      clearTimeout(playbackTimer);
      playbackTimer = setTimeout(() => {
        const message = microphoneSignal || replyReceived ? 'Voice ended.' : 'Voice ended. No microphone signal was detected.';
        stop(message, 'ended');
      }, lookupReplyShown ? lookupPlaybackTailMs : playbackTailMs);
      playbackTimer.unref();
    }
    function setFinishDeadline() {
      clearTimeout(finishTimer);
      finishTimer = setTimeout(() => {
        if (lookup) stop('ChatGPT took too long to finish the lookup.', 'ended');
        else if (speakingLookup) stop('The lookup result is shown. Voice playback timed out.', 'ended');
        else if (awaitingReply) stop('Voice ended before ChatGPT returned a complete reply.', 'ended');
        else stop('Voice ended.', 'ended');
      }, lookup || speakingLookup ? lookupFinishLimitMs : finishLimitMs);
      finishTimer.unref();
    }
    function finishLookupSpeech() {
      clearTimeout(speechTimer);
      speechTimer = undefined;
      speakingLookup = null;
      awaitingReply = Boolean(lookup) || followupConfirmed;
      afterPlayback();
    }
    function deliverLookup(turn) {
      const answer = lookup.answer;
      lookup = null;
      const result = turn.status === 'completed' && answer ? answer : 'I couldn’t complete that lookup. Please try again.';
      tell('reply', { text: result, partial: false });
      replyReceived = true;
      lookupReplyShown = true;
      followupFrames = 0;
      followupConfirmed = false;
      followupAudio = false;
      clearTimeout(speechTimer);
      speechTimer = undefined;
      speakingLookup = turn.id;
      awaitingReply = true;
      if (finishing) setFinishDeadline();
      const text = result.replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, '$1');
      worker.request('thread/realtime/appendSpeech', { threadId, text }).catch(() => {
        if (abort.signal.aborted || speakingLookup !== turn.id) return;
        finishLookupSpeech();
        tell('speechUnavailable');
      });
    }
    state.stop = stop;
    timer = setTimeout(() => stop('Voice session ended. Start a new conversation to continue.', 'ended'), 20 * 60000);
    timer.unref();
    heartbeat = setInterval(() => {
      if (!alive || !validToken(token)) return stop('Voice connection closed. Sign in again if needed.');
      alive = false;
      socket.ping();
    }, 15000);
    heartbeat.unref();
    socket.on('pong', () => { alive = true; });
    socket.once('close', () => stop());
    socket.once('error', () => stop());
    socket.on('message', (data, binary) => {
      if (!online || finishing) return;
      if (!validToken(token)) return stop('Drift admin access expired.');
      if (!binary) {
        if (data.toString() !== 'finish') return;
        finishing = true;
        setFinishDeadline();
        // The WebRTC audio worklet sends silence once its microphone queue drains.
        // Keep that connection open for turn detection and the spoken response.
        afterPlayback();
        return;
      }
      if (data.length !== frameBytes) return;
      const now = Date.now();
      if (now - intervalStart >= 1000) { intervalStart = now; received = 0; }
      if (++received > 48) return;
      const audible = hasAudioSignal(data);
      if (lookupReplyShown && !lookup && !followupConfirmed) {
        // V3's flat captions have no turn ID. Only fresh microphone activity can
        // make a delayed caption eligible to belong to a follow-up.
        followupFrames = audible ? followupFrames + 1 : 0;
        if (followupFrames === followupSpeechFrames) {
          followupConfirmed = true;
          awaitingReply = true;
          microphoneSignal = true;
          tell('input');
        }
      } else if (!awaitingReply && audible) {
        assistant = '';
        followupAudio = false;
        awaitingReply = true;
        microphoneSignal = true;
        tell('input');
      }
      media.input(data);
    });

    try {
      const process = await newApp();
      if (abort.signal.aborted) { process.close(); return; }
      worker = process;
      worker.once('closed', () => stop('ChatGPT on Latitude disconnected.'));
      if (!await worker.signedIn()) return stop('Link your ChatGPT account on Latitude first.', 'linkRequired');
      abort.signal.throwIfAborted();
      const { thread } = await worker.request('thread/start', {
        cwd, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never',
        developerInstructions: 'Answer voice requests concisely. Use live web search for time-sensitive public facts. Give the result and include a source link. Do not use local files or commands.',
        config: {
          features: { shell_tool: false, apps: false, multi_agent: false, browser_use: false, computer_use: false, hooks: false },
          web_search: 'live'
        }
      });
      threadId = thread.id;
      abort.signal.throwIfAborted();
      media = await createMedia({
        browserPath: options.browserPath, sandboxPath: options.sandboxPath, signal: abort.signal,
        sendAudio(frame) {
          if (!online || socket.readyState !== WebSocket.OPEN || socket.bufferedAmount >= frameBytes * 12) return;
          socket.send(frame);
          if (!speakingLookup && !followupConfirmed && !finishing) return;
          if (!hasAudioSignal(frame)) return;
          if (!speakingLookup && followupConfirmed && !lookup) followupAudio = true;
          if (speakingLookup || (followupAudio && awaitingReply && !lookup)) {
            // WebRTC audio can end without a final caption from the realtime provider.
            clearTimeout(speechTimer);
            speechTimer = setTimeout(() => {
              if (speakingLookup) return finishLookupSpeech();
              speechTimer = undefined;
              awaitingReply = false;
              afterPlayback();
            }, lookupSpeechQuietMs);
            speechTimer.unref();
          } else afterPlayback();
        },
        ended: () => stop('The audio connection to ChatGPT closed.')
      });
      abort.signal.throwIfAborted();
      let acceptAnswer, rejectAnswer;
      let answerTimer;
      const answer = new Promise((resolve, reject) => {
        acceptAnswer = resolve;
        rejectAnswer = reject;
        answerTimer = setTimeout(() => reject(new Error('ChatGPT did not start the audio session.')), 18000);
        answerTimer.unref();
      });
      answer.catch(() => {}); // A provider error can arrive before the start RPC returns.
      const abortAnswer = () => rejectAnswer(new Error('Voice connection closed.'));
      abort.signal.addEventListener('abort', abortAnswer, { once: true });
      worker.on('notification', (method, params) => {
        if (params?.threadId !== threadId || abort.signal.aborted) return;
        if (method === 'thread/realtime/sdp' && typeof params.sdp === 'string') acceptAnswer(params.sdp);
        if (method === 'thread/realtime/error') stop('ChatGPT could not keep the voice session open.');
        if (method === 'thread/realtime/closed') stop('ChatGPT ended the voice session.', 'ended');
        if (method === 'thread/realtime/itemAdded' && params.item?.type === 'handoff_request') {
          if (!lookup) {
            lookup = { turnId: null, answer: '' };
            if (speakingLookup) finishLookupSpeech();
            assistant = '';
            awaitingReply = true;
            clearTimeout(playbackTimer);
            if (finishing) setFinishDeadline();
            tell('lookup');
          }
          return;
        }
        if (method === 'turn/started' && lookup && !lookup.turnId) lookup.turnId = params.turn?.id;
        if (lookup?.turnId && method === 'item/completed' && params.turnId === lookup.turnId &&
            params.item?.type === 'agentMessage' && params.item.phase !== 'commentary' && typeof params.item.text === 'string') {
          const text = params.item.text;
          if (text.trim()) lookup.answer = text.slice(0, 131072);
        }
        if (lookup?.turnId && method === 'turn/completed' && params.turn?.id === lookup.turnId) deliverLookup(params.turn);
        if (params.role === 'user' && method === 'thread/realtime/transcript/delta' &&
            followupConfirmed && speakingLookup && typeof params.delta === 'string' && params.delta.trim()) finishLookupSpeech();
        if (params.role === 'user' && method === 'thread/realtime/transcript/done' && typeof params.text === 'string' && params.text.trim()) {
          if (lookupReplyShown && !lookup && !followupConfirmed) return;
          if (!followupAudio) awaitingReply = true;
          microphoneSignal = true;
          if (awaitingReply) clearTimeout(playbackTimer);
          tell('heard');
        }
        if (params.role === 'assistant' || params.role === 'model') {
          if (speakingLookup && method === 'thread/realtime/transcript/done' && typeof params.text === 'string' && params.text.trim()) {
            if (!speechTimer) finishLookupSpeech();
            return;
          }
          const delta = method === 'thread/realtime/transcript/delta' && typeof params.delta === 'string';
          // A flat final caption can arrive after lookup playback has gone quiet.
          // A new streaming caption or audible response can open the follow-up.
          if (lookup || (lookupReplyShown && (speakingLookup || !followupConfirmed || (!delta && !followupAudio)))) return;
          if (delta) {
            lookupReplyShown = false;
            assistant = (assistant + params.delta).slice(0, 131072);
            tell('reply', { text: assistant, partial: true });
          }
          if (method === 'thread/realtime/transcript/done' && typeof params.text === 'string') {
            lookupReplyShown = false;
            tell('reply', { text: params.text.slice(0, 131072), partial: false });
            replyReceived = true;
            awaitingReply = false;
            assistant = '';
            afterPlayback();
          }
        }
        if (method === 'thread/realtime/itemAdded' || method === 'thread/realtime/itemCompleted') {
          const image = imageFromItem(params.item);
          if (image && socket.bufferedAmount < frameBytes * 12) tell('image', { data: image, mime: 'image/png' });
        }
      });
      try {
        await worker.request('thread/realtime/start', {
          threadId, outputModality: 'audio', version: 'v3', includeStartupContext: false,
          clientManagedHandoffs: true, delegationAckFiller: false,
          prompt: 'You are a conversational assistant in Drift. Wait for the user to speak. Reply directly to simple requests. Delegate requests for current public information, including weather, to the lookup agent and wait for the result. Do not claim you have checked something before the result arrives. Keep responses concise.',
          transport: { type: 'webrtc', sdp: media.offer }
        });
        await media.connect(await answer);
      } finally {
        clearTimeout(answerTimer);
        abort.signal.removeEventListener('abort', abortAnswer);
      }
      abort.signal.throwIfAborted();
      online = true;
      tell('ready');
    } catch (error) {
      // The underlying error may contain provider signaling data or filenames.
      stop(error.message === 'ChatGPT did not start the audio session.' ? error.message : 'Could not start voice on Latitude.');
    }
  }

  function attach(server) {
    server.on('upgrade', (req, socket, head) => {
      let url;
      try { url = new URL(req.url, 'http://localhost'); } catch { socket.destroy(); return; }
      if (url.pathname !== socketRoute) {
        if (server.listenerCount('upgrade') === 1) socket.destroy();
        return;
      }
      const key = url.searchParams.get('ticket');
      const ticket = tickets.get(key);
      if (!sameSecureOrigin(req) || !ticket || ticket.expires <= Date.now() || !validToken(ticket.token) || active || linking) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      tickets.delete(key);
      wss.handleUpgrade(req, socket, head, client => { conversation(client, ticket.token); });
    });
  }

  return {
    attach,
    close() {
      active?.stop();
      if (linking) finishLink(linking, 'cancelled');
      tickets.clear();
    }
  };
}
module.exports = { createLiveVoice };

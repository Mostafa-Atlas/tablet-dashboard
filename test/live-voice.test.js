const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { mkdtemp, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const WebSocket = require('ws');
const { createDashboard } = require('../server');

async function fixture(t, dependencies = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'drift-live-test-'));
  const dashboard = createDashboard({ dataDir: dir, liveVoice: dependencies });
  await dashboard.ready;
  const server = dashboard.app.listen(0, '127.0.0.1');
  dashboard.attachVoice(server);
  await once(server, 'listening');
  t.after(async () => {
    dashboard.stopBackground();
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const setup = await fetch(origin + '/api/setup', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user: 'voice-admin', pass: 'voice-test-password' })
  });
  assert.equal(setup.status, 200);
  const { token } = await setup.json();
  function request(suffix, { method = 'POST', auth = token, from = origin } = {}) {
    return fetch(origin + '/api/live-voice' + suffix, {
      method, headers: { Origin: from, ...(auth ? { Authorization: 'Bearer ' + auth } : {}) }
    });
  }
  const connect = ticket => new WebSocket(origin.replace('http:', 'ws:') + '/api/live-voice/connect?ticket=' + ticket, { origin });
  return { request, connect };
}

class ChatGPTFixture extends EventEmitter {
  constructor(signedIn, calls) { super(); this.linked = signedIn; this.calls = calls; }
  async initialize() {}
  async signedIn() { return this.linked; }
  async request(method, params) {
    this.calls.push([method, params]);
    if (method === 'thread/start') return { thread: { id: 'voice-thread' } };
    if (method === 'thread/realtime/start') {
      this.emit('notification', 'thread/realtime/sdp', { threadId: 'voice-thread', sdp: 'answer' });
      return {};
    }
    if (method === 'account/login/start') return {
      type: 'chatgptDeviceCode', loginId: 'attempt',
      verificationUrl: 'https://auth.openai.com/codex/device', userCode: 'TEST-1234'
    };
    return {};
  }
  close() { this.emit('closed'); }
}

const options = { binary: '/test/chatgpt', browserPath: '/test/chromium' };

test('Latitude voice is opt-in and only issues tickets to signed-in administrators on a secure same-origin page', async t => {
  const disabled = await fixture(t, { options: {} });
  assert.deepEqual(await (await disabled.request('', { method: 'GET' })).json(), { enabled: false });
  const enabled = await fixture(t, { options });
  assert.equal((await enabled.request('/ticket', { auth: '' })).status, 401);
  assert.equal((await enabled.request('/ticket', { from: 'https://elsewhere.example' })).status, 403);
  assert.equal((await enabled.request('/ticket')).status, 200);
});

test('voice relays microphone frames, audio, Markdown and safe image payloads, then ends the upstream session', async t => {
  const calls = [];
  const mock = new ChatGPTFixture(true, calls);
  let bridge, received, closeMedia;
  const mediaClosed = new Promise(resolve => { closeMedia = resolve; });
  const f = await fixture(t, {
    options,
    createApp: () => mock,
    async createMedia(params) {
      bridge = params;
      return {
        offer: 'offer',
        async connect(answer) { assert.equal(answer, 'answer'); },
        input(frame) { received = frame; },
        close: closeMedia
      };
    }
  });
  const { ticket } = await (await f.request('/ticket')).json();
  const socket = f.connect(ticket);
  t.after(() => socket.terminate());
  const [welcome, binary] = await once(socket, 'message');
  assert.equal(binary, false);
  assert.deepEqual(JSON.parse(welcome), { type: 'ready' });
  const another = f.connect(ticket);
  another.on('error', () => {});
  const [, rejected] = await once(another, 'unexpected-response');
  assert.equal(rejected.statusCode, 403);
  rejected.resume();
  another.terminate();

  const reply = once(socket, 'message');
  mock.emit('notification', 'thread/realtime/transcript/done', { threadId: 'voice-thread', role: 'assistant', text: '## Exact reply' });
  assert.deepEqual(JSON.parse((await reply)[0]), { type: 'reply', text: '## Exact reply', partial: false });
  const image = once(socket, 'message');
  const picture = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jr9sAAAAASUVORK5CYII=';
  mock.emit('notification', 'thread/realtime/itemAdded', { threadId: 'voice-thread', item: { type: 'image_generation_call', result: picture } });
  assert.deepEqual(JSON.parse((await image)[0]), { type: 'image', mime: 'image/png', data: picture });
  const audio = once(socket, 'message');
  const frame = Buffer.alloc(3840, 42);
  bridge.sendAudio(frame);
  assert.deepEqual(await audio, [frame, true]);
  await new Promise(resolve => socket.send(frame, resolve));
  const waiting = Date.now() + 1000;
  while (!received && Date.now() < waiting) await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(received, frame);
  const end = once(socket, 'close');
  socket.close();
  await Promise.all([end, mediaClosed]);
  assert.ok(calls.some(([method]) => method === 'thread/realtime/stop'));
});

test('ending voice stops microphone input and delivers a delayed reply before closing', async t => {
  const calls = [];
  const mock = new ChatGPTFixture(true, calls);
  let relay, inputCount = 0;
  const f = await fixture(t, {
    options,
    createApp: () => mock,
    async createMedia(params) {
      relay = params;
      return { offer: 'offer', connect: async () => {}, input() { inputCount++; }, close() {} };
    }
  });
  const { ticket } = await (await f.request('/ticket')).json();
  const socket = f.connect(ticket);
  t.after(() => socket.terminate());
  await once(socket, 'message');
  const frame = Buffer.alloc(3840, 42);
  const input = once(socket, 'message');
  socket.send(frame);
  assert.equal(JSON.parse((await input)[0]).type, 'input');
  socket.send('finish');
  socket.send(frame);
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(inputCount, 1);
  assert.ok(!calls.some(([method]) => method === 'thread/realtime/stop'));

  const text = once(socket, 'message');
  mock.emit('notification', 'thread/realtime/transcript/done', {
    threadId: 'voice-thread', role: 'assistant', text: 'Reply after microphone closed.'
  });
  assert.equal(JSON.parse((await text)[0]).text, 'Reply after microphone closed.');
  const audio = once(socket, 'message');
  relay.sendAudio(frame);
  assert.deepEqual(await audio, [frame, true]);
  const ended = once(socket, 'message');
  const closed = once(socket, 'close');
  assert.equal(JSON.parse((await ended)[0]).type, 'ended');
  await closed;
  assert.ok(calls.some(([method]) => method === 'thread/realtime/stop'));
});

test('a lookup stays open after the spoken acknowledgment and returns the completed result', async t => {
  const calls = [];
  const mock = new ChatGPTFixture(true, calls);
  const f = await fixture(t, {
    options,
    createApp: () => mock,
    async createMedia() {
      return { offer: 'offer', connect: async () => {}, input() {}, close() {} };
    }
  });
  const { ticket } = await (await f.request('/ticket')).json();
  const socket = f.connect(ticket);
  t.after(() => socket.terminate());
  await once(socket, 'message');
  const notify = (method, params) => mock.emit('notification', method, { threadId: 'voice-thread', ...params });
  const next = () => once(socket, 'message').then(([data]) => JSON.parse(data));
  assert.equal(calls.find(([method]) => method === 'thread/start')[1].config.web_search, 'live');
  let event = next();
  notify('thread/realtime/itemAdded', { item: { type: 'handoff_request', handoff_id: 'search' } });
  assert.deepEqual(await event, { type: 'lookup' });
  notify('turn/started', { turn: { id: 'lookup-turn' } });
  notify('thread/realtime/transcript/done', { role: 'assistant', text: 'Checking Cairo now.' });
  socket.send('finish');
  await new Promise(resolve => setTimeout(resolve, 1650));
  assert.ok(!calls.some(([method]) => method === 'thread/realtime/stop'));

  const result = 'Cairo is 18°C. [Forecast](https://weather.example/cairo)';
  notify('item/completed', { turnId: 'lookup-turn', item: { type: 'agentMessage', phase: 'final_answer', text: result } });
  notify('item/completed', { turnId: 'other-turn', item: { type: 'agentMessage', phase: 'final_answer', text: 'Unrelated text.' } });
  notify('item/completed', { turnId: 'lookup-turn', item: { type: 'agentMessage', phase: 'commentary', text: 'A progress update.' } });
  event = next();
  notify('turn/completed', { turn: { id: 'lookup-turn', status: 'completed' } });
  assert.deepEqual(await event, { type: 'reply', text: result, partial: false });
  assert.deepEqual(calls.find(([method]) => method === 'thread/realtime/appendSpeech')[1], {
    threadId: 'voice-thread', text: 'Cairo is 18°C. Forecast'
  });
  event = next();
  const closed = once(socket, 'close');
  notify('thread/realtime/transcript/done', { role: 'assistant', text: 'Checking now.' });
  await new Promise(resolve => setTimeout(resolve, 1650));
  assert.ok(!calls.some(([method]) => method === 'thread/realtime/stop'));
  notify('thread/realtime/transcript/delta', { role: 'assistant', delta: 'It’s 18 degrees' });
  notify('thread/realtime/transcript/done', { role: 'assistant', text: 'It’s 18 degrees in Cairo.' });
  notify('thread/realtime/transcript/done', { role: 'user', text: 'What is the weather in Cairo?' });
  assert.equal((await event).type, 'ended');
  await closed;
});

async function lookupFollowup(t, { userFinal, assistantFinal }) {
  const calls = [];
  const mock = new ChatGPTFixture(true, calls);
  let relay, microphoneFrames = 0;
  const f = await fixture(t, {
    options,
    createApp: () => mock,
    async createMedia(bridge) {
      relay = bridge;
      return { offer: 'offer', connect: async () => {}, input() { microphoneFrames++; }, close() {} };
    }
  });
  const { ticket } = await (await f.request('/ticket')).json();
  const socket = f.connect(ticket);
  t.after(() => socket.terminate());
  const notify = (method, params) => mock.emit('notification', method, { threadId: 'voice-thread', ...params });
  const next = () => once(socket, 'message', { signal: t.signal }).then(([data]) => JSON.parse(data));
  assert.deepEqual(await next(), { type: 'ready' });

  const question = 'What is the weather in Cairo?';
  let event = next();
  notify('thread/realtime/itemAdded', { item: { type: 'handoff_request', input_transcript: question } });
  assert.deepEqual(await event, { type: 'lookup' });
  notify('turn/started', { turn: { id: 'weather' } });
  const result = '\nCairo is 18°C. [Forecast](https://weather.example/cairo)  \n';
  notify('item/completed', { turnId: 'weather', item: { type: 'agentMessage', phase: 'final_answer', text: result } });
  event = next();
  notify('turn/completed', { turn: { id: 'weather', status: 'completed' } });
  assert.deepEqual(await event, { type: 'reply', text: result, partial: false });

  const audio = once(socket, 'message', { signal: t.signal });
  const frame = Buffer.alloc(3840, 42);
  relay.sendAudio(frame);
  assert.deepEqual(await audio, [frame, true]);
  await new Promise(resolve => setTimeout(resolve, 1350));

  event = next();
  notify('thread/realtime/transcript/done', { role: 'user', text: question });
  notify('thread/realtime/transcript/delta', { role: 'assistant', delta: 'It’s 18 degrees.' });
  socket.send(frame); // One frame of noise must not open the follow-up.
  socket.send(Buffer.alloc(3840));
  socket.send(frame);
  socket.send(frame);
  socket.send(frame);
  assert.deepEqual(await event, { type: 'input' });
  assert.equal(microphoneFrames, 5);

  notify('thread/realtime/transcript/done', { role: 'assistant', text: 'Late caption from the lookup.' });
  notify('thread/realtime/transcript/delta', { role: 'user', delta: question });
  if (userFinal === 'early') {
    event = next();
    notify('thread/realtime/transcript/done', { role: 'user', text: question });
    assert.deepEqual(await event, { type: 'heard' });
  }
  const followupAudio = once(socket, 'message', { signal: t.signal });
  relay.sendAudio(frame);
  assert.deepEqual(await followupAudio, [frame, true]);
  event = next();
  notify('thread/realtime/transcript/delta', { role: 'assistant', delta: 'Here is another answer.' });
  assert.deepEqual(await event, { type: 'reply', text: 'Here is another answer.', partial: true });
  if (assistantFinal) {
    event = next();
    notify('thread/realtime/transcript/done', { role: 'assistant', text: 'Here is another answer.' });
    assert.deepEqual(await event, { type: 'reply', text: 'Here is another answer.', partial: false });
  }
  if (userFinal === 'late') {
    event = next();
    notify('thread/realtime/transcript/done', { role: 'user', text: question });
    assert.deepEqual(await event, { type: 'heard' });
  }
  if (!assistantFinal) {
    await new Promise(resolve => setTimeout(resolve, 1350));
    event = next();
    socket.send(frame);
    assert.deepEqual(await event, { type: 'input' });
    event = next();
    notify('thread/realtime/transcript/delta', { role: 'assistant', delta: 'A new reply.' });
    assert.deepEqual(await event, { type: 'reply', text: 'A new reply.', partial: true });
  }
  assert.equal(socket.readyState, WebSocket.OPEN);
  assert.ok(!calls.some(([method]) => method === 'thread/realtime/stop'));
}

test('fresh speech can repeat the exact lookup text after an old final caption', { timeout: 6000 }, t => {
  return lookupFollowup(t, { userFinal: 'early', assistantFinal: true });
});

test('follow-up audio and replies work before a late final user caption', { timeout: 6000 }, t => {
  return lookupFollowup(t, { userFinal: 'late', assistantFinal: true });
});

test('missing final captions do not stop live follow-up audio or the next reply', { timeout: 6000 }, t => {
  return lookupFollowup(t, { assistantFinal: false });
});

test('voice asks the owner to link ChatGPT and never starts a session with an unlinked account', async t => {
  const calls = [];
  const mock = new ChatGPTFixture(false, calls);
  const f = await fixture(t, { options, createApp: () => mock });
  const { ticket } = await (await f.request('/ticket')).json();
  const socket = f.connect(ticket);
  t.after(() => socket.terminate());
  const [reply] = await once(socket, 'message');
  assert.equal(JSON.parse(reply).type, 'linkRequired');
  assert.ok(!calls.some(([method]) => method === 'thread/start'));
  assert.deepEqual(await (await f.request('/link')).json(), {
    state: 'pending', url: 'https://auth.openai.com/codex/device', code: 'TEST-1234'
  });
  mock.emit('notification', 'account/login/completed', { success: true });
  assert.deepEqual(await (await f.request('/link-status')).json(), { state: 'linked' });
});

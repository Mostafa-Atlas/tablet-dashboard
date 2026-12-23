const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { EventEmitter } = require('node:events');

class ChatGPTAppServer extends EventEmitter {
  constructor(binary, profile, cwd) {
    super();
    const env = { ...process.env, CODEX_HOME: profile };
    // Account-linked Voice never falls through to metered API-key authentication.
    for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN', 'CHATGPT_AUTH_TOKEN']) delete env[key];
    this.child = spawn(binary, ['app-server', '-c', 'cli_auth_credentials_store="file"'], { cwd, env, stdio: ['pipe', 'pipe', 'ignore'] });
    this.pending = new Map();
    this.nextId = 0;
    this.closed = false;
    const lines = createInterface({ input: this.child.stdout });
    lines.on('line', line => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message.method) {
        if (message.id !== undefined) {
          this.write({ id: message.id, error: { code: -32601, message: 'Interactive tool requests are disabled in Drift Voice' } });
        } else {
          this.emit('notification', message.method, message.params);
        }
        return;
      }
      const complete = this.pending.get(message.id);
      if (!complete) return;
      this.pending.delete(message.id);
      complete(message.error ? new Error('ChatGPT could not complete the voice request.') : null, message.result);
    });
    const close = () => {
      if (this.closed) return;
      this.closed = true;
      for (const complete of this.pending.values()) complete(new Error('ChatGPT on Latitude disconnected.'));
      this.pending.clear();
      this.emit('closed');
    };
    this.child.stdin.on('error', close);
    this.child.once('error', close);
    this.child.once('exit', close);
  }

  write(message) {
    if (!this.closed && this.child.stdin.writable) this.child.stdin.write(JSON.stringify(message) + '\n');
  }

  request(method, params, timeout = 15000) {
    if (this.closed) return Promise.reject(new Error('ChatGPT on Latitude is unavailable.'));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('ChatGPT on Latitude took too long to respond.'));
      }, timeout);
      timer.unref();
      this.pending.set(id, (error, result) => {
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(result);
      });
      this.write({ id, method, params });
    });
  }

  async initialize() {
    await this.request('initialize', {
      clientInfo: { name: 'drift_voice', version: '1.0.0' },
      capabilities: { experimentalApi: true }
    });
    this.write({ method: 'initialized' });
  }

  async signedIn() {
    const result = await this.request('account/read', { refreshToken: false });
    return result?.account?.type === 'chatgpt';
  }

  close() {
    if (this.closed) return;
    this.child.stdin.end();
    this.child.kill();
    const kill = setTimeout(() => { if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill('SIGKILL'); }, 2500);
    kill.unref();
  }
}

module.exports = { ChatGPTAppServer };

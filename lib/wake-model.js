const { createWriteStream } = require('node:fs');
const { rename, rm, stat } = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const { join } = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const NAME = 'vosk-model-small-en-us-0.15.tar.gz';
const URL = `https://raw.githubusercontent.com/ccoreilly/vosk-browser/a4b0d0fe60359e5ea9800f810f6b6f6c1d2b03c6/models/${NAME}`;
const SHA256 = 'f0b24bb92a48ca575b6a96500d6b543f0f079c573dfe85bbe16001fc0404e1d8';
const BYTES = 41_184_862;

function serveWakeModel(dataDir, fetchImpl) {
  const file = join(dataDir, NAME);
  let installing;

  async function install() {
    const existing = await stat(file).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (existing?.isFile() && existing.size === BYTES) return;

    const signal = AbortSignal.timeout(90_000);
    const response = await fetchImpl(URL, { signal });
    if (!response.ok || !response.body) throw new Error('Wake model download failed');
    const tmp = `${file}.${randomUUID()}.tmp`;
    const hash = createHash('sha256');
    let bytes = 0;
    const verify = new Transform({
      transform(chunk, encoding, callback) {
        bytes += chunk.length;
        if (bytes > BYTES) return callback(new Error('Wake model exceeds its expected size'));
        hash.update(chunk);
        callback(null, chunk);
      }
    });
    try {
      await pipeline(Readable.fromWeb(response.body), verify, createWriteStream(tmp, { flags: 'wx' }), { signal });
      if (bytes !== BYTES || hash.digest('hex') !== SHA256) throw new Error('Wake model checksum mismatch');
      await rename(tmp, file);
    } finally {
      await rm(tmp, { force: true });
    }
  }

  return async (req, res) => {
    try {
      installing ||= install().finally(() => { installing = null; });
      await installing;
      if (!res.destroyed) res.type('application/gzip').sendFile(NAME, { root: dataDir, maxAge: '7d' });
    } catch {
      if (!res.destroyed) res.status(502).json({ error: 'The offline wake model could not be downloaded.' });
    }
  };
}

module.exports = { serveWakeModel };

/* Move credentials.json between machines WITHOUT plaintext passwords in transit.
 *
 * For moving to another machine (e.g. laptop <-> desktop). credentials.json is gitignored and must
 * never travel in plain text. This wraps it in AES-256-GCM with a key derived from a passphrase
 * (scrypt). The encrypted file can go by email; the passphrase travels separately - the user types
 * it, it is never written down next to the file.
 *
 *   node creds-transfer.js encrypt <plain.json> <out.enc>     # passphrase from CREDS_PASSPHRASE
 *   node creds-transfer.js decrypt <in.enc> <out.json>        # CREDS_PASSPHRASE, else asks for it
 *
 * GCM authenticates: a wrong passphrase or a damaged file stops with an error and writes nothing.
 * The decrypted file is plain text - import the ids you need (`node creds.js add ...`, or merge the
 * accounts arrays after `node creds.js backup`), then delete it, the .enc file, and the email.
 * Never write the output inside the repo unless it is gitignored (*.enc already is).
 */

const crypto = require('crypto');
const fs = require('fs');
const readline = require('readline');

const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function deriveKey(passphrase, salt) {
  return crypto.scryptSync(passphrase, salt, 32, SCRYPT);
}

function encrypt(plainPath, outPath, passphrase) {
  const plain = fs.readFileSync(plainPath);
  JSON.parse(plain.toString('utf8')); // refuse to wrap something that is not JSON
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveKey(passphrase, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  const envelope = {
    format: 'autoapply-creds-transfer',
    version: 1,
    cipher: 'aes-256-gcm',
    kdf: 'scrypt',
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
  fs.writeFileSync(outPath, JSON.stringify(envelope, null, 2));
  console.log(`encrypted ${plain.length} bytes -> ${outPath}`);
}

function decrypt(encPath, outPath, passphrase) {
  const envelope = JSON.parse(fs.readFileSync(encPath, 'utf8'));
  if (envelope.format !== 'autoapply-creds-transfer' || envelope.version !== 1) {
    throw new Error('not an autoapply-creds-transfer v1 file');
  }
  const salt = Buffer.from(envelope.salt, 'base64');
  const key = crypto.scryptSync(passphrase, salt, 32, { N: envelope.N, r: envelope.r, p: envelope.p, maxmem: SCRYPT.maxmem });
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  let plain;
  try {
    plain = Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]);
  } catch (e) {
    throw new Error('wrong passphrase or damaged file - nothing written');
  }
  const parsed = JSON.parse(plain.toString('utf8'));
  fs.writeFileSync(outPath, plain);
  const count = Array.isArray(parsed.accounts) ? parsed.accounts.length : 'unknown';
  console.log(`decrypted -> ${outPath} (${count} accounts)`);
}

function askPassphrase() {
  return new Promise(function (resolve) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question('Passphrase: ', function (answer) {
      rl.close();
      resolve(answer.trim());
    });
  });
}

async function main() {
  const cmd = process.argv[2];
  const inPath = process.argv[3];
  const outPath = process.argv[4];
  if (!['encrypt', 'decrypt'].includes(cmd) || !inPath || !outPath) {
    console.error('usage: node creds-transfer.js encrypt|decrypt <in> <out>');
    process.exit(1);
  }
  if (fs.existsSync(outPath)) {
    console.error(`refusing to overwrite ${outPath}`);
    process.exit(1);
  }
  let passphrase = process.env.CREDS_PASSPHRASE;
  if (!passphrase && cmd === 'decrypt') passphrase = await askPassphrase();
  if (!passphrase || passphrase.length < 16) {
    console.error('need a passphrase of 16+ characters (CREDS_PASSPHRASE)');
    process.exit(1);
  }
  try {
    if (cmd === 'encrypt') encrypt(inPath, outPath, passphrase);
    else decrypt(inPath, outPath, passphrase);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}

main();

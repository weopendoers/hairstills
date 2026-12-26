import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { applyControl, sampleAccounts } from '../browser/drive-bench/bench.mjs';
import { Drive, FOLDER, Google } from '../browser/drive-bench/drive.mjs';
import { createCloud } from '../src/cloud.mjs';

const real = 'https://www.googleapis.com';
const email = 'robin.vale@example.com';

function connect(google) {
  const verifier = 'fictional-verifier';
  const code = google.authorize(email, { scope: 'drive.file', redirect: 'back', offline: true, challenge: createHash('sha256').update(verifier).digest('base64url') });
  const grant = google.token(new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: 'back' }));
  const request = async (target, { method = 'GET', headers = {}, body } = {}) => {
    const result = await google.api({ method, url: new URL(target), body: Buffer.from(body ? await new Response(body).arrayBuffer() : []),
      headers: Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value])) })
      .catch(error => { throw error.drop ? new TypeError('Failed to fetch') : error; });
    return new Response(result.body, result);
  };
  return { ...grant, cloud: createCloud(grant.access_token, new AbortController().signal, request) };
}

async function publish(cloud) {
  const publisherId = await cloud.prepareParent(undefined, { create: true });
  const blob = new Blob(['fictional encrypted journal'], { type: 'application/octet-stream' });
  const record = { id: await cloud.reserveJournalId(), journalId: 'a'.repeat(32), revision: crypto.randomUUID(), parents: [], size: blob.size,
    sha256: createHash('sha256').update(await blob.bytes()).digest('hex') };
  const verify = Object.assign(start => start?.(), { supportsDispatch: true });
  return { record, blob, send: () => cloud.publishJournal(record, blob, verify, undefined, { publisherId }) };
}

test('the app’s own Drive client can save, list and read a journal', async () => {
  const google = new Google({ drives: sampleAccounts(), base: real });
  const { cloud } = connect(google);
  const upload = await publish(cloud);
  await upload.send();
  const [saved] = await cloud.listJournals(upload.record.journalId);
  assert.equal(saved.id, upload.record.id);
  assert.equal(await (await cloud.downloadJournal(saved)).text(), 'fictional encrypted journal');
  const drive = google.drives.get(email);
  assert.deepEqual(drive.children(drive.root).map(file => file.name), ['OpenDoers']);
});

test('trash, restore and permanent deletion follow Drive', async () => {
  const google = new Google({ drives: sampleAccounts(), base: real });
  const { cloud } = connect(google);
  const upload = await publish(cloud);
  await upload.send();
  const drive = google.drives.get(email), used = drive.usage();
  applyControl(google, { drive: [['trash', 'OpenDoers']] });
  assert.equal(drive.describe(drive.files.get(upload.record.id)).trashed, true);
  assert.equal(drive.describe(drive.files.get(upload.record.id)).explicitlyTrashed, false);
  assert.equal(drive.usage(), used, 'trash still counts toward storage');
  assert.deepEqual(await cloud.listJournals(), []);
  applyControl(google, { drive: [['restore', 'OpenDoers']] });
  assert.equal((await cloud.listJournals()).length, 1);
  applyControl(google, { drive: [['delete', 'OpenDoers']] });
  assert.equal(await cloud.journalFile(upload.record.id), null);
  const folder = drive.create({ name: 'Old', mimeType: FOLDER });
  drive.trash(folder.id);
  drive.purge(Date.now() + 31 * 86_400_000);
  assert.equal(drive.files.size, 0);
});

test('faults reach the app as Google would report them', async () => {
  const google = new Google({ drives: sampleAccounts(), base: real });
  const first = connect(google);
  const upload = await publish(first.cloud);
  applyControl(google, { storage: 'full' });
  await assert.rejects(upload.send(), /storage is full/);
  applyControl(google, { storage: 'free', faults: { cut: 'after' } });
  await upload.send();
  assert.equal((await first.cloud.listJournals()).length, 1, 'a lost reply is found again');
  applyControl(google, { faults: { status: 429, reason: 'rateLimitExceeded' } });
  await assert.rejects(first.cloud.listJournals(), /request limit/);
  applyControl(google, { reset: true, revoke: true });
  await assert.rejects(first.cloud.listJournals(), { code: 'AUTH_REQUIRED' });
  assert.throws(() => google.token(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: first.refresh_token })), { reason: 'invalid_grant' });
});

test('an app sees only its own files, and a saved Drive loads unchanged', () => {
  const [drive] = sampleAccounts();
  const hidden = drive.create({ name: 'OpenDoers', mimeType: FOLDER }, undefined, false);
  assert.throws(() => drive.visible(hidden.id), { status: 404 });
  drive.create({ name: 'photo.jpg', mimeType: 'image/jpeg' }, Buffer.from('fictional'));
  const saved = JSON.parse(JSON.stringify(drive.save()));
  const copy = Drive.load(saved);
  assert.deepEqual(JSON.parse(JSON.stringify(copy.save())), saved);
  assert.equal([...copy.files.values()].at(-1).bytes.toString(), 'fictional');
});

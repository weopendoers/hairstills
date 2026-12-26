// Random edits on two or three devices that sync through a simulated Drive.
// npm test does not run this. The same seed always gives the same run.
//
//   node test/tools/random-sync.mjs --code HEAD --third same --count 500
//
// --code   the version on two devices: a git commit, or "." for the working copy
// --third  a third device: "same", "none" or a git commit
// --from, --count   the seeds, --jobs   parallel processes
// Look at one seed with --from <seed> --count 1 --log
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values: options } = parseArgs({ options: {
  code: { type: 'string', default: '.' }, third: { type: 'string', default: 'same' },
  from: { type: 'string', default: '1' }, count: { type: 'string', default: '100' },
  jobs: { type: 'string', default: String(Math.max(1, availableParallelism() - 2)) },
  log: { type: 'boolean', default: false }, worker: { type: 'boolean', default: false },
} });
const from = Number(options.from), count = Number(options.count);

if (options.worker) await work();
else await start();

async function start() {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const temporary = mkdtempSync(join(tmpdir(), 'hair-stills-random-sync-'));
  function tree(name, ref) {
    if (ref === '.') return resolve(root);
    const target = join(temporary, name);
    mkdirSync(target);
    execFileSync('tar', ['x', '-C', target], { input: execFileSync('git', ['archive', ref, 'src', 'test', 'package.json'], { cwd: root, maxBuffer: 2 ** 30 }) });
    return target;
  }
  try {
    const code = tree('code', options.code);
    const third = ['same', 'none'].includes(options.third) ? options.third : tree('third', options.third);
    const jobs = Math.min(count, Number(options.jobs)), lines = [];
    await Promise.all(Array.from({ length: jobs }, (_, job) => new Promise((done, fail) => {
      const first = from + Math.floor(count * job / jobs), next = from + Math.floor(count * (job + 1) / jobs);
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker', '--code', code, '--third', third,
        '--from', String(first), '--count', String(next - first), ...(options.log ? ['--log'] : [])], { stdio: ['ignore', 'pipe', 'inherit'] });
      let text = '';
      child.stdout.on('data', data => { text += data; });
      child.on('exit', status => { lines.push(...text.trim().split('\n')); status ? fail(new Error('A worker stopped.')) : done(); });
    })));
    const results = lines.filter(line => line.startsWith('{')).map(JSON.parse).sort((a, b) => a.seed - b.seed);
    if (options.log) for (const line of lines) if (!line.startsWith('{')) console.log(line);
    const bad = results.filter(result => result.problems.length), kinds = {};
    for (const { seed, problems } of bad) for (const problem of new Set(problems)) (kinds[problem] ??= []).push(seed);
    console.log(`${options.code} with third device ${options.third}: ${results.length} runs, ${bad.length} with a problem`);
    for (const [problem, seeds] of Object.entries(kinds)) console.log(`  ${seeds.length} × ${problem}: ${seeds.slice(0, 12).join(' ')}`);
    process.exitCode = bad.length || results.length !== count ? 1 : 0;
  } finally { rmSync(temporary, { recursive: true, force: true }); }
}

function random(seed) {
  return () => {
    seed = seed + 0x6D2B79F5 | 0;
    let x = Math.imul(seed ^ seed >>> 15, 1 | seed);
    x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x;
    return ((x ^ x >>> 14) >>> 0) / 4294967296;
  };
}

async function work() {
  const load = (tree, path) => import(pathToFileURL(join(tree, path)));
  const fixture = await load(options.code, 'test/fixtures/journal-drive.mjs');
  const { removeSession, removeHistoryPhoto } = await load(options.code, 'src/shared.mjs');
  const erase = await load(options.code, 'src/drive-erase.mjs');
  const { fullId } = await load(options.code, 'src/photo-copies.mjs');
  const { pictures } = await load(options.code, 'src/linked-photos.mjs');
  let old;
  if (!['same', 'none'].includes(options.third)) {
    old = { ...await load(options.third, 'test/fixtures/journal-drive.mjs'), ...await load(options.third, 'src/vault.mjs'),
      ...await load(options.third, 'src/linked-photos.mjs'), ...await load(options.third, 'src/journal-graph.mjs') };
  }
  // IDs decide the order of new check-ins, so they come from the seed too.
  let draw;
  crypto.randomUUID = () => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(draw() * 16).toString(16));
  for (let seed = from; seed < from + count; seed++) {
    draw = random(seed + 1e9);
    console.log(JSON.stringify({ seed, problems: await run(seed, { fixture, removeSession, removeHistoryPhoto, pictures, old, erase }) }));
  }
}

async function run(seed, { fixture, removeSession, removeHistoryPhoto, pictures, old, erase }) {
  const { jpeg, linkedFixture, memoryDatabase, owner, password, session } = fixture;
  const next = random(seed), pick = list => list[Math.floor(next() * list.length)];
  const cleanup = [], errors = new Set(), log = line => options.log && console.log(line);
  const lab = await linkedFixture({ after: action => cleanup.push(action) });
  await lab.enable();
  await lab.sync();
  const settings = { api: lab.api, measure: lab.measure, encode: async () => jpeg() };
  async function joinOld() {
    const [head] = (await old.journalGraph(lab.api, lab.first.vault.journalId)).heads;
    const database = globalThis.indexedDB = memoryDatabase();
    const blob = await old.downloadVersion(lab.api, head, { password, measure: lab.measure });
    const item = await old.device(await old.restore(blob, password), database, lab.cloud, head.id);
    cleanup.push(() => item.vault.close());
    const saved = await item.persistence.read();
    await item.persistence.write(saved, { ...saved, publisherId: 'publisher', readable: true });
    return item;
  }
  const devices = [lab.first, await lab.join()];
  if (options.third !== 'none') devices.push(old ? await joinOld() : await lab.join());
  const name = device => 'ABC'[devices.indexOf(device)];
  const rows = device => device.store.get().sessions;
  const written = [], deleted = new Set(), forgotten = new Set();
  let day = 10, number = 0;

  async function sync(device, answers = true) {
    try {
      let result = await device.sync(null, settings);
      if (result.kind === 'conflict' && answers) {
        log(name(device) + ' keeps both: ' + result.checkIns.map(({ left, right }) => [left, right].map(item => item ?
          [item.date, item.condition, item.notes.replace(/\n/g, '/'), item.photos.front.id.slice(0, 4), item.history?.length ?? 0].join(' ') : 'deleted').join(' <> ')).join('; '));
        result = await device.sync({ ...result, choices: Object.fromEntries(result.checkIns.map(item => [item.id, 'both'])) }, settings);
      }
      return result.kind;
    } catch (error) {
      // The person edited while sync was running. The next sync continues.
      if (error.code === 'LOCAL_EDIT') return 'again';
      errors.add(name(device) + ' ' + (error.code ?? '') + ' ' + error.message);
      return 'error';
    }
  }
  const photo = () => new Blob([crypto.randomUUID().repeat(512)], { type: 'image/jpeg' });
  for (let step = 0; step < 22; step++) {
    const device = pick(devices), chance = next(), row = pick(rows(device));
    const change = action => device.store.update(journal => action(journal.sessions.find(item => item.id === row.id), journal));
    if (chance < 0.2 && row) {
      const word = 'n' + ++number;
      await change(item => { item.notes += ' ' + word; });
      written.push([row.id, word]);
      log(`${name(device)} writes ${word} in ${row.date}`);
    } else if (chance < 0.3 && row) {
      const condition = pick(['wet', 'damp', 'dry']);
      await change(item => { item.condition = condition; });
      log(`${name(device)} sets ${row.date} to ${condition}`);
    } else if (chance < 0.4) {
      const added = session(String(day++), 'n' + ++number);
      added.photos.front.blob = photo();
      await device.store.update(journal => { journal.sessions.push(added); });
      written.push([added.id, 'n' + number]);
      log(`${name(device)} adds ${added.date}`);
    } else if (chance < 0.46 && rows(device).length > 3) {
      // Someone who deletes a copy made by "Keep both" deletes its words too.
      deleted.add(row.id);
      for (const word of row.notes.match(/n\d+/g) ?? []) forgotten.add(word);
      await device.store.update(journal => removeSession(journal, row.id));
      log(`${name(device)} deletes ${row.date}`);
    } else if (chance < 0.55 && row) {
      const retake = { id: crypto.randomUUID(), blob: photo() };
      await change(item => {
        item.history = [...item.history ?? [], { view: 'front', date: item.date, condition: item.condition, photo: item.photos.front }];
        item.photos.front = retake;
      });
      log(`${name(device)} takes ${row.date} again`);
    } else if (chance < 0.59 && row?.history?.length) {
      await device.store.update(journal => { removeHistoryPhoto(journal, row.id, row.history[0].photo.id); });
      log(`${name(device)} deletes an earlier photo of ${row.date}`);
    } else log(`${name(device)} syncs: ${await sync(device)}`);
  }

  const problems = [];
  const expected = written.filter(([id, word]) => !deleted.has(id) && !forgotten.has(word)).map(([, word]) => word);
  const holds = (list, word) => list.some(item => (item.notes.match(/n\d+/g) ?? []).includes(word));
  // Without any answer all devices must come to rest, and nothing may be gone.
  let rest = false;
  for (let round = 0, before = -1; round < 20 && !rest; round++) {
    const kinds = [];
    for (const device of devices) kinds.push(await sync(device, false));
    const uploads = lab.cloud.puts.length;
    rest = uploads === before && kinds.every(kind => kind === 'synced' || kind === 'conflict');
    before = uploads;
    log('without answers: ' + kinds + ', uploads ' + uploads);
  }
  if (!rest) problems.push('syncs without end while a question is open');
  if (expected.some(word => !holds(devices.flatMap(rows), word))) problems.push('a note is gone before any answer');
  let quiet = 0;
  for (let round = 0; round < 40 && quiet < 2; round++) {
    const kinds = [];
    for (const device of devices) kinds.push(await sync(device));
    quiet = kinds.every(kind => kind === 'synced') ? quiet + 1 : 0;
    log('with answers: ' + kinds + ', uploads ' + lab.cloud.puts.length);
  }
  if (quiet < 2) problems.push('does not settle after the answers' + (errors.size ? ': ' + [...errors].join('; ') : ''));
  const uploads = lab.cloud.puts.length;
  for (const device of devices) await sync(device);
  if (lab.cloud.puts.length !== uploads) problems.push('uploads without a change');
  const content = device => rows(device).map(item => [item.id, item.notes, item.condition, item.history?.length ?? 0].join()).sort().join('|');
  if (new Set(devices.map(content)).size > 1) problems.push('devices differ at the end');
  if (expected.some(word => !holds(rows(devices[0]), word))) problems.push('a note is lost');
  if (rows(devices[0]).some(item => { const lines = item.notes.split('\n'); return new Set(lines).size < lines.length; })) problems.push('a note line is repeated');
  if (devices.some(device => [...pictures(device.store.get())].some(item => !item.photo.blob?.size))) problems.push('a photo is missing');
  // Deleted pictures are in Trash, and no picture that is still in use is.
  const jpegs = [...lab.photos.files.values()].filter(file => file.mimeType === 'image/jpeg');
  // A device that kept a deleted picture asks before it saves it again. It can
  // name the smaller version of the picture.
  const asked = new Set();
  for (const device of devices) for (const id of (await device.persistence.read()).gone ?? []) asked.add(fullId(id));
  const used = erase.photoKeys(devices[0].store.get()), key = file => erase.fileKey(file.appProperties);
  const live = new Set(jpegs.filter(file => !file.trashed).map(key));
  if ([...used].some(item => !live.has(item) && !asked.has(item.split(' ')[0]))) problems.push('a picture in use is not in Drive');
  if ([...live].some(item => !used.has(item))) problems.push('a deleted picture is still in Drive');
  // One device deletes the whole journal. The others must not bring it back.
  if (!old && !problems.length) {
    const { vault } = devices[0];
    await erase.eraseInDrive({ api: lab.api, journalId: vault.journalId, keys: used, guard: async () => {},
      openIndex: async record => vault.indexRows(await lab.api.downloadJournal(record)) });
    await devices[1].store.update(journal => { journal.sessions.push(session('28', 'after the deletion')); });
    const kinds = [];
    for (const device of devices.slice(1)) kinds.push(await sync(device));
    if (kinds.some(kind => kind !== 'erased')) problems.push('a device ignores the deleted journal');
    if ([...lab.cloud.files.values(), ...jpegs].some(file => !file.trashed) || lab.cloud.puts.length !== uploads) problems.push('a deleted journal is still in Drive');
  }
  for (const device of devices) log(name(device) + ' ' + rows(device).map(item => item.date.slice(-2) + ':' + item.notes.replace(/\n/g, '/')).join(' | '));
  for (const action of cleanup) await action();
  return problems;
}

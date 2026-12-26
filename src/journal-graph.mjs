import { JournalSyncError } from './journal-sync-state.mjs';

export const missingVersion = () => new JournalSyncError('MISSING_VERSION',
  'The list of saved versions in Drive does not add up. Your photos and notes are safe on this device. Try again in a few minutes.');

export const replacementLimit = 12;
// Clocks and uploads overlap by seconds. A longer gap shows which came first.
const presumeAfter = 10 * 60 * 1000;

// Every version names the versions before it by the end of their file ID.
// A deleted file then leaves a gap in Drive but not in the order of versions.
export const shortId = id => id.slice(-12);

export function replacementIds(record) {
  const { supersedes, supersededIds } = record;
  if (supersedes === undefined && supersededIds === undefined) return [];
  if (supersededIds !== undefined && (!Array.isArray(supersededIds) ||
      !supersededIds.length || supersededIds.length >= replacementLimit)) throw missingVersion();
  const ids = [supersedes, ...(supersededIds ?? [])];
  if (new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string' ||
      !/^[A-Za-z0-9_-]+$/.test(id) || id === record.id || record.parents.includes(id))) throw missingVersion();
  return ids;
}

// Files can be deleted in Drive at any time. Look for each pinned version and
// parent once, then describe the history from what is still there.
export async function journalGraph(api, journalId, pinned = [], known) {
  const files = new Map();
  const absent = new Set();
  function add(record) {
    if (files.has(record.id) || record.journalId !== journalId) throw missingVersion();
    files.set(record.id, record);
  }
  for (const record of await api.listJournals(journalId)) add(record);
  async function get(id) {
    if (files.has(id) || absent.has(id)) return;
    const record = await api.journalFile(id);
    if (!record) { absent.add(id); return; }
    if (record.id !== id) throw missingVersion();
    add(record);
  }
  const pins = [pinned].flat().filter(Boolean);
  for (const id of pins) await get(id);
  for (const record of files.values()) {
    for (const parent of record.parents) await get(parent);
  }
  return describeGraph(files, { own: pins, ...known });
}

// own: versions this device wrote or installed. They are never presumed old.
// lineage: what this device remembers about versions that are gone, as a map
// from a short ID to the short IDs before it.
export function describeGraph(files, { own = [], lineage = new Map() } = {}) {
  const present = new Map([...files.values()].map(record => [shortId(record.id), record]));
  const presumed = new Map();
  function before(record, listed = true) {
    // A write that never landed must not become a required parent. An
    // interrupted replacement stays below its correction once it appears.
    const ids = [...record.parents, ...replacementIds(record).filter(id => files.has(id))].map(shortId);
    if (!listed) return ids;
    return [...ids, ...(record.older ?? []), ...(presumed.get(record.id) ?? [])];
  }
  function sorted(listed) {
    // Check for cycles without recursion, including long journal histories.
    const waiting = new Map(), children = new Map([...present.keys()].map(id => [id, []]));
    for (const [id, record] of present) {
      const parents = [...new Set(before(record, listed))].filter(parent => present.has(parent));
      waiting.set(id, parents.length);
      for (const parent of parents) children.get(parent).push(id);
    }
    const done = [...waiting.keys()].filter(id => !waiting.get(id));
    for (const id of done) {
      for (const child of children.get(id)) {
        waiting.set(child, waiting.get(child) - 1);
        if (!waiting.get(child)) done.push(child);
      }
    }
    return done.length === present.size;
  }
  if (!sorted(false)) throw missingVersion();
  const listed = sorted(true);

  // Nearest versions come first.
  function ancestors(...ids) {
    const visited = new Set(ids.map(shortId));
    for (const id of visited) {
      const record = present.get(id);
      for (const parent of record ? before(record, listed) : lineage.get(id) ?? []) visited.add(parent);
    }
    return visited;
  }
  function findHeads() {
    const covered = new Set();
    for (const [id, record] of present) {
      for (const parent of before(record, listed)) {
        covered.add(parent);
        if (!present.has(parent)) for (const earlier of lineage.get(parent) ?? []) if (earlier !== id) covered.add(earlier);
      }
    }
    return [...present].filter(([id]) => !covered.has(id)).map(([, record]) => record)
      .sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));
  }
  let heads = findHeads();
  if (listed && heads.length > 1) {
    // Earlier app versions named only the direct parents. If one of those is
    // gone, a clearly older loose end is what came before it.
    const gaps = [...files.values()].filter(record => !record.older &&
      record.parents.some(id => !files.has(id) && !lineage.has(shortId(id))));
    for (const old of heads) {
      if (own.includes(old.id)) continue;
      const gap = gaps.find(record => record.id !== old.id && record.created > old.created + presumeAfter &&
        !ancestors(old.id).has(shortId(record.id)));
      if (gap) presumed.set(gap.id, [...(presumed.get(gap.id) ?? []), shortId(old.id)]);
    }
    if (presumed.size) heads = findHeads();
  }
  return { files, heads, ancestors, present, before: record => before(record, listed) };
}

// Complete encrypted copies, photos included, that came before a version with
// ordinary photo files. Sync does not need them any more.
export function replacedVersions(graph, head) {
  if (graph.heads.length !== 1 || graph.heads[0].id !== head || !graph.heads[0].linked) return [];
  const past = graph.ancestors(head);
  return [...graph.files.values()].filter(file => !file.linked && past.has(shortId(file.id)));
}

// The graph with takeovers counted like parents. Use it only for check-ins
// that were not waiting for an answer. Heads and answers never depend on it.
export function takeoverGraph(graph) {
  const before = record => [...graph.before(record), ...(record.took ?? []).map(({ version }) => version)];
  function ancestors(id) {
    const visited = new Set([shortId(id)]);
    for (const item of visited) {
      const record = graph.present.get(item);
      for (const earlier of record ? before(record) : graph.ancestors(item)) visited.add(earlier);
    }
    return visited;
  }
  return { ...graph, before, ancestors };
}

// The version both sides started from. A file that is gone can still be that
// version if this device remembers its content.
export function commonBase(graph, left, right, remembered) {
  const first = graph.ancestors(left), second = graph.ancestors(right);
  const shared = [...first].filter(id => second.has(id));
  const latest = new Set(shared);
  for (const id of shared) {
    const record = graph.present.get(id);
    if (record) for (const parent of graph.before(record)) latest.delete(parent);
  }
  const files = [...latest].map(id => graph.present.get(id)).filter(Boolean);
  const known = remembered && latest.has(shortId(remembered));
  // Two devices can make the same merge, and the order around a gap is
  // unknown. Any shared version is a safe start.
  const base = known ? graph.files.get(remembered) : files.sort((a, b) => b.created - a.created)[0];
  return { base: base ?? null, remembered: Boolean(known) && !base };
}

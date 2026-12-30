/**
 * The weighted selection works on serialized UTF-8 bytes. Every block
 * includes its own header and final blank line, even the last one.
 * @typedef {{ id:string, title:string, text:string, priority:number, mode:'auto'|'pin'|'skip' }} Block
 * @typedef {{ limit:number, blocks:Block[] }} Project
 * @typedef {{ cost:number, mask:bigint }} Choice
 */
export const MAX_BYTES = 1048576;
export const MAX_INPUT = 2097152;
export const MAX_BLOCKS = 120;
const encoder = new TextEncoder();
export class InputError extends Error {}

/** @param {string} text */
export const bytes = text => encoder.encode(text).byteLength;

/** @param {Pick<Block,'text'|'title'>} block */
export const markdown = block => '## ' + block.title + '\n' + block.text + '\n\n';

/** @param {unknown} value @param {string[]} allowed @param {string} label
 * @returns {Record<string,unknown>} */
function fields(value, allowed, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InputError(label + ' must be an object.');
  if (Object.keys(value).some(k => !allowed.includes(k))) throw new InputError(label + ' has an unexpected field.');
  return /** @type {Record<string,unknown>} */ (value);
}

/** @param {unknown} value @param {number} index @returns {Block} */
function readBlock(value, index) {
  const where = 'Section ' + (index + 1);
  const {id, title, text, priority, mode = 'auto'} = fields(value, ['id','title','text','priority','mode'], where);
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,48}$/.test(id)) throw new InputError(where + ' needs a short ID using letters, numbers, dashes or underscores.');
  if (typeof title !== 'string' || !title.trim() || title.length > 120 || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(title)) {
    throw new InputError(where + ' needs a single-line title of at most 120 characters.');
  }
  if (typeof text !== 'string' || !text.trim()) throw new InputError(where + ' needs some text.');
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text)) throw new InputError(where + ' contains a control character.');
  if (/[\uD800-\uDFFF]/u.test(title) || /[\uD800-\uDFFF]/u.test(text)) throw new InputError(where + ' has an incomplete Unicode character.');
  if (typeof priority !== 'number' || !Number.isInteger(priority) || priority < 1 || priority > 5) throw new InputError(where + ' needs a priority from 1 to 5.');
  if (mode !== 'auto' && mode !== 'pin' && mode !== 'skip') throw new InputError(where + ' has an invalid mode. Choose auto, pin or skip.');
  return {id,title,text,priority,mode};
}

/** @param {unknown} value @returns {Project} */
export function validate(value) {
  const {limit, blocks} = fields(value,['limit','blocks'],'Project');
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 0 || limit > MAX_BYTES) {
    throw new InputError('Choose a whole byte limit from 0 to 1,048,576.');
  }
  if (!Array.isArray(blocks) || blocks.length > MAX_BLOCKS) throw new InputError('Supply an array of up to 120 sections.');
  const seen = new Set();
  let size = 0;
  /** @type {Block[]} */
  const result = [];
  for (const [index,item] of blocks.entries()) {
    const block = readBlock(item, index);
    if (seen.has(block.id)) throw new InputError('Use a distinct ID for every section.');
    seen.add(block.id);
    size += bytes(markdown(block));
    if (size > MAX_INPUT) throw new InputError('Keep total Markdown under 2 MiB.');
    result.push(block);
  }
  const project = { limit, blocks:result };
  // Leave room for an editor to raise the limit and for a pin to change back to auto.
  const overhead = String(MAX_BYTES).length - String(limit).length + result.filter(b=>b.mode==='pin').length;
  if (bytes(JSON.stringify(project)) + overhead > MAX_INPUT) throw new InputError('Keep project JSON under 2 MiB, including mode fields.');
  return project;
}

/** @param {string} source */
export function readProject(source) {
  if (source.length > MAX_INPUT || bytes(source) > MAX_INPUT) throw new InputError('Choose a JSON file up to 2 MiB.');
  let parsed;
  try { parsed = JSON.parse(source.replace(/^\uFEFF/,'')); }
  catch { throw new InputError('Open a valid project JSON file.'); }
  return validate(parsed);
}

/** Decode once and leave the optional leading BOM for readProject.
 * @param {Uint8Array<ArrayBuffer> | ArrayBuffer} data */
export function decodeProject(data) {
  if (data.byteLength > MAX_INPUT) throw new InputError('Choose a JSON file up to 2 MiB.');
  let source;
  try { source = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data); }
  catch { throw new InputError('Use UTF-8 encoded JSON.'); }
  return readProject(source);
}

/** Older sections occupy higher mask bits to break ties by input order.
 * @param {Block[]} blocks */
function measure(blocks) {
  return blocks.map((block, index) => ({
    ...block, size:bytes(markdown(block)), bit:1n << BigInt(blocks.length-index-1)
  }));
}

/**
 * Keep the cheapest subset for each priority total. Loop backwards
 * so no section can be taken twice.
 * @param {ReturnType<typeof measure>} items @param {number} limit
 */
function choices(items, limit) {
  const pins = items.filter(block=>block.mode === 'pin');
  const required = pins.reduce((sum,b)=>sum + b.size, 0);
  const shortfall = Math.max(0, required - limit);
  /** @type {(Choice | undefined)[]} */
  const best = [{cost:0,mask:0n}];
  if (!shortfall) {
    for (const block of items) {
      if (block.mode !== 'auto' || block.size > limit - required) continue;
      for (let p = best.length - 1; p >= 0; p--) {
        const prefix = best[p];
        if (!prefix) continue;
        const cost = prefix.cost + block.size;
        if (cost + required > limit) continue;
        const mask = prefix.mask | block.bit;
        const next = p + block.priority;
        const previous = best[next];
        if (!previous || cost < previous.cost || (cost === previous.cost && mask > previous.mask)) {
          best[next] = {cost,mask};
        }
      }
    }
  }
  return {required, shortfall, best};
}

/** @param {Project} value */
export function pack(value) {
  const {blocks,limit} = validate(value);
  const items = measure(blocks);
  const {required,shortfall,best} = choices(items,limit);
  const chosen = best.at(-1)?.mask ?? 0n;
  let output = '', score = 0, used = 0;
  const sections = items.map(block => {
    const {id, size, mode} = block;
    const include = !shortfall && (mode === 'pin' || (block.bit & chosen) !== 0n);
    if (include) {
      output += markdown(block);
      score += block.priority;
      used += size;
    }
    const reason = mode === 'skip' ? 'skipped' : shortfall ? 'blocked'
      : mode === 'pin' ? 'pinned' : include ? 'selected' : 'omitted';
    return {id, size, include, reason};
  });
  return { limit, used, required, shortfall, score, sections, output };
}

/**
 * Find the first limit at or above the current one where this section is selected
 * without changing any modes. A particular section may disappear at a larger
 * limit, so binary search on its inclusion would give the wrong answer.
 * @param {Project} value @param {string} id
 */
export function fit(value, id) {
  const {blocks,limit} = validate(value);
  const items = measure(blocks);
  const target = items.find(b => b.id === id);
  if (!target) throw new InputError('Choose an existing section ID.');
  const {required,best} = choices(items,MAX_BYTES);
  const pins = items.reduce((mask,b) => b.mode === 'pin' ? mask | b.bit : mask, 0n);
  let current = 0n;
  /** @type {Choice | undefined} */
  let next;
  // Only the first affordable state for each limit can win. Scanning in
  // descending score order visits these states in strictly decreasing cost.
  let cheapestHigher = Infinity;
  for (let score = best.length - 1; score >= 0; score--) {
    const candidate = best[score];
    if (!candidate || candidate.cost >= cheapestHigher) continue;
    cheapestHigher = candidate.cost;
    const cost = required + candidate.cost;
    if (cost > MAX_BYTES) continue;
    const mask = pins | candidate.mask;
    if (mask & target.bit) next = {cost:Math.max(cost,limit),mask};
    if (cost <= limit) {
      current = mask;
      break;
    }
  }
  /** @param {bigint} mask */
  const ids = mask => items.filter(b => mask & b.bit).map(b => b.id);
  /** @param {bigint} mask */
  const delta = mask => ({
    added:ids(mask & ~current),
    removed:ids(current & ~mask),
  });
  const pinned = choices(items.map(b => b === target ? {...b,mode:'pin'} : b),limit);
  return {
    id, mode:target.mode, size:target.size, limit, included:Boolean(current & target.bit),
    next:next ? {limit:next.cost, extra:next.cost-limit, ...delta(next.mask)} : null,
    pin:{required:pinned.required,shortfall:pinned.shortfall,
      changes:pinned.shortfall ? null : delta(pins | target.bit | (pinned.best.at(-1)?.mask ?? 0n))},
  };
}

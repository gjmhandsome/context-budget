import {MAX_BLOCKS, MAX_BYTES, MAX_INPUT, InputError, validate, decodeProject, pack, fit} from './pack.mjs';

/** @typedef {import('./pack.mjs').Project} Project */
/** @typedef {import('./pack.mjs').Block} Block */
/** @typedef {{project:Project, source:string}} Snapshot */
/** @param {string} id */
function get(id) {
  const element = document.getElementById(id);
  if (!element) throw new Error('Missing '+id);
  return element;
}
/** @param {string} id */
const input = id => /** @type {HTMLInputElement} */ (get(id));
/** @param {string} id */
const button = id => /** @type {HTMLButtonElement} */ (get(id));
/** @param {number} n */
const number = n => n.toLocaleString('en-US');
const limit = input('limit'), range = input('range'), file = input('file');
const editor = /** @type {HTMLDialogElement} */ (get('edit'));
const confirmation = /** @type {HTMLDialogElement} */ (get('confirm'));
const guide = /** @type {HTMLDialogElement} */ (get('guide'));
const body = /** @type {HTMLTextAreaElement} */ (get('body'));
const priority = /** @type {HTMLSelectElement} */ (get('priority'));
const mode = /** @type {HTMLSelectElement} */ (get('mode'));
const feedback = get('feedback');
const output = get('output');
const panel = /** @type {HTMLDetailsElement} */ (get('fit'));
const target = /** @type {HTMLSelectElement} */ (get('target'));
const applyLimit = button('use-limit');
const hint = feedback.textContent;
const labels = {pinned:'Pinned',selected:'Selected',omitted:'Didn’t fit',skipped:'Skipped',blocked:'Blocked'};
/** @type {Snapshot} */
let state = {project:{limit:520,blocks:[]},source:'Empty project'};
/** @type {Snapshot[]} */
const history = [];
/** @type {Project|undefined} */
let sample;
let editing = -1;
let changingLimit = false;
let dirty = false;
let initialDraft = '';

function draft() {
  return JSON.stringify([input('title').value,body.value,mode.value,priority.value]);
}

function scrollHint() {
  const more = output.scrollHeight - output.clientHeight - output.scrollTop > 2;
  get('format').textContent = more ? 'UTF-8 · Scroll for more ↓' : 'UTF-8 · Markdown';
}
output.addEventListener('scroll',scrollHint);
new ResizeObserver(scrollHint).observe(output);

/** @param {string} id @param {string} text */
function notice(id,text) {
  get(id).textContent = text;
  get(id).hidden = !text;
}
/** @param {unknown} e */
const explain = e => e instanceof InputError ? e.message : 'Could not read this file. Choose UTF-8 project JSON.';

/** @param {Project} next @param {string} [source] */
function commit(next, source = state.source) {
  const project = validate(next);
  history.push(state);
  if (history.length > 10) history.shift();
  state = {project,source};
  changingLimit = false;
  dirty = true;
  notice('error','');
  refresh();
}

/** @param {Block} block @param {number} index */
function row(block,index) {
  const entry = document.createElement('div');
  entry.className = 'entry';
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'edit-trigger';
  edit.addEventListener('click',()=>showEditor(index));
  const rank = document.createElement('span');
  rank.className = 'rank';
  rank.textContent = String(index+1).padStart(2,'0');
  rank.setAttribute('aria-hidden','true');
  const identity = document.createElement('span');
  identity.className = 'identity';
  const title = document.createElement('b');
  title.textContent = block.title;
  const detail = document.createElement('span');
  detail.className = 'detail';
  identity.append(title,detail);
  edit.append(rank,identity);
  edit.title = 'Edit '+block.title;
  const reason = document.createElement('span');
  reason.className = 'reason';
  reason.id = 'reason-'+index;
  const select = document.createElement('select');
  select.setAttribute('aria-label','Selection for '+block.title);
  select.setAttribute('aria-describedby',reason.id);
  for (const key of ['auto','pin','skip']) {
    select.add(new Option(key.slice(0,1).toUpperCase()+key.slice(1),key));
  }
  select.value = block.mode;
  select.addEventListener('change',()=>{
    const blocks = [...state.project.blocks];
    blocks[index] = {...block,mode:/** @type {Block['mode']} */(select.value)};
    commit({...state.project,blocks});
    get('entries').querySelectorAll('select')[index]?.focus({preventScroll:true});
  });
  const pencil = document.createElementNS('http://www.w3.org/2000/svg','svg');
  pencil.setAttribute('viewBox','0 0 20 20');
  pencil.setAttribute('aria-hidden','true');
  const nib = document.createElementNS('http://www.w3.org/2000/svg','path');
  nib.setAttribute('d','m3 17 4-1 10-10-3-3L4 13Zm9-12 3 3');
  pencil.append(nib);
  edit.append(pencil);
  entry.append(edit,reason,select);
  return entry;
}

function refresh() {
  const {blocks,limit:value} = state.project;
  get('source').textContent = state.source;
  button('undo').disabled = !history.length;
  button('add').disabled = blocks.length >= MAX_BLOCKS;
  get('total').textContent = String(blocks.length);
  limit.value = String(value);
  get('entries').replaceChildren(...blocks.map(row));
  const previous = target.value;
  target.replaceChildren(...blocks.map((b,i)=>new Option((i+1)+' · '+b.title,b.id)));
  target.value = previous;
  if (!blocks.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'Add a section or open a project JSON file to begin.';
    get('entries').append(empty);
  }
  update(true);
}

/** @param {boolean} adjustScale */
function update(adjustScale) {
  const result = pack(state.project);
  const valid = limit.validity.valid && Number.isInteger(limit.valueAsNumber);
  const blocked = !valid || result.shortfall > 0;
  const included = result.sections.filter(b=>b.include);
  const total = result.sections.reduce((sum,s)=>sum+s.size,0);
  if (adjustScale) {
    range.max = String(Math.min(MAX_BYTES,Math.max(1024,result.limit,Math.ceil(total/256)*256)));
  }
  range.value = String(result.limit);
  get('used').textContent = valid ? number(result.used) : '—';
  get('used').parentElement?.classList.toggle('dense',result.limit>=10000);
  get('of').textContent = valid ? '/ '+number(result.limit)+' B' : '';
  get('count').textContent = valid ? included.length+' of '+result.sections.length+' included' : 'Check the limit';
  get('count').setAttribute('href', valid ? '#preview' : '#limit');
  get('left').textContent = !valid ? '' : result.shortfall ? number(result.shortfall)+' B over' : number(result.limit-result.used)+' B free';
  const status = [get('count').textContent,get('left').textContent].join(', ');
  if (get('result-status').textContent!==status) get('result-status').textContent = status;
  document.querySelector('.summary')?.classList.toggle('blocked',blocked);
  limit.setAttribute('aria-invalid',String(!valid));
  notice('problem',!valid ? 'Enter a whole byte limit from 0 to 1,048,576.' :
    result.shortfall ? 'Pinned sections need '+number(result.required)+' B. Raise the limit by '+number(result.shortfall)+' B or unpin a section.' : '');
  get('meter').replaceChildren();
  const rows = get('entries').children;
  result.sections.forEach((section,index)=>{
    const entry = /** @type {HTMLElement} */ (rows[index]);
    const block = state.project.blocks[index];
    if (!block) return;
    const reason = valid ? section.reason : 'blocked';
    entry.dataset.state = reason;
    const detail = /** @type {HTMLElement} */ (entry.querySelector('.detail'));
    detail.textContent = number(section.size)+' B · Priority '+block.priority;
    const annotation = /** @type {HTMLElement} */ (entry.querySelector('.reason'));
    annotation.textContent = labels[/** @type {keyof labels} */ (reason)];
    if (!section.include || !valid) return;
    const segment = document.createElement('i');
    segment.className = section.reason;
    segment.title = block.title+' · '+number(section.size)+' B';
    segment.style.width = (section.size/result.limit*100)+'%';
    get('meter').append(segment);
  });
  const payload = blocked ? '' : result.output;
  if (output.textContent!==payload) {
    output.textContent = payload;
    output.scrollTop = 0;
  }
  output.dataset.empty = blocked ? 'Resolve the budget before exporting.' : 'No sections selected.';
  requestAnimationFrame(scrollHint);
  get('score').textContent = 'Priority sum '+(blocked ? '—' : result.score);
  button('copy').disabled = button('download').disabled = !payload;
  for (const control of ['add','save']) button(control).disabled = !valid || (control==='add' && state.project.blocks.length>=MAX_BLOCKS);
  for (const control of get('entries').querySelectorAll('button,select')) {
    /** @type {HTMLButtonElement|HTMLSelectElement} */ (control).disabled = !valid;
  }
  feedback.textContent = hint;
  panel.hidden = !valid || result.sections.length === 0;
  if (!panel.open || !target.value) {
    const omitted = result.sections.find(s => s.reason === 'omitted' || s.reason === 'blocked');
    target.value = omitted?.id ?? result.sections[0]?.id ?? '';
  }
  renderFit();
}

function renderFit() {
  if (!panel.open || panel.hidden || !target.value) return;
  const {next,pin,included,mode} = fit(state.project,target.value);
  const titles = new Map(state.project.blocks.map((b,i)=>[b.id,(i+1)+' · '+b.title]));
  /** @param {{added:string[],removed:string[]}} change */
  function changes(change) {
    const also = change.added.filter(id=>id!==target.value);
    const removed = change.removed.map(id=>titles.get(id));
    return (also.length ? ' Also adds '+also.map(id=>titles.get(id)).join(', ')+'.' : '')
      + (removed.length ? ' Drops '+removed.join(', ')+'.' : ' Keeps all current sections.');
  }
  let message = included ? 'Already included at '+number(state.project.limit)+' B.'
    : mode === 'skip' ? 'Skipped. Raising the limit alone cannot include this section.'
    : next ? 'First fits at '+number(next.limit)+' B (+'+number(next.extra)+' B).'+changes(next)
    : 'No selection up to '+number(MAX_BYTES)+' B includes this section.';
  if (!included && mode !== 'pin') {
    message += '\n'+(pin.changes ? 'Pin at '+number(state.project.limit)+' B.'+changes(pin.changes)
      : pin.required > MAX_BYTES ? 'Pinning would exceed the maximum limit.'
      : 'Pinning needs '+number(pin.shortfall)+' B more.');
  }
  get('scenario').textContent = message;
  applyLimit.hidden = !next?.extra;
  if (next?.extra) applyLimit.textContent = 'Use '+number(next.limit)+' B';
}
panel.addEventListener('toggle',renderFit);
target.addEventListener('change',renderFit);
applyLimit.addEventListener('click',()=>{
  if (panel.hidden || !target.value) return;
  const {next} = fit(state.project,target.value);
  if (next?.extra) {
    commit({...state.project,limit:next.limit});
    target.focus();
  }
});

function onLimit() {
  if (limit.validity.valid && Number.isInteger(limit.valueAsNumber) && state.project.limit!==limit.valueAsNumber) {
    if (!changingLimit) {
      history.push(state);
      if (history.length > 10) history.shift();
    }
    state = {...state,project:{...state.project,limit:limit.valueAsNumber}};
    dirty = changingLimit = true;
    button('undo').disabled = false;
  }
  update(false);
}
limit.addEventListener('input',onLimit);
limit.addEventListener('change',()=>{changingLimit=false;update(true);});
range.addEventListener('input',()=>{limit.value=range.value;onLimit();});
range.addEventListener('change',()=>{changingLimit=false;});

button('undo').addEventListener('click',()=>{
  const previous = history.pop();
  if (previous) {
    state = previous;
    changingLimit = false;
    dirty = true;
    notice('error','');
    refresh();
  }
});
button('new').addEventListener('click',()=>commit({limit:state.project.limit,blocks:[]},'Empty project'));
button('sample').addEventListener('click',()=>{if(sample) commit(sample,'Sample · Library hold policy');});
button('help').addEventListener('click',()=>guide.showModal());
button('close-guide').addEventListener('click',()=>guide.close());

/** @param {number} index */
function showEditor(index) {
  editing = index;
  const block = state.project.blocks[index];
  get('edit-title').textContent = block ? 'Edit section' : 'Add section';
  button('remove').hidden = !block;
  input('title').value = block?.title ?? '';
  body.value = block?.text ?? '';
  priority.value = String(block?.priority ?? 3);
  mode.value = block?.mode ?? 'auto';
  initialDraft = draft();
  notice('edit-error','');
  editor.showModal();
}

button('add').addEventListener('click',()=>showEditor(-1));
function dismissEditor() {
  if (draft()===initialDraft) editor.close();
  else confirmation.showModal();
}
editor.addEventListener('cancel',event=>{event.preventDefault();dismissEditor();});
button('cancel').addEventListener('click',dismissEditor);
button('keep').addEventListener('click',()=>confirmation.close());
button('discard').addEventListener('click',()=>{confirmation.close();editor.close();});
button('remove').addEventListener('click',()=>{
  const blocks = state.project.blocks.filter((_,i)=>i!==editing);
  editor.close();
  commit({...state.project,blocks});
  const neighbor = get('entries').querySelectorAll('button')[Math.min(editing,blocks.length-1)];
  (neighbor ?? button('add')).focus();
});
get('editor').addEventListener('submit',event=>{
  event.preventDefault();
  try {
    const blocks = [...state.project.blocks];
    const previous = blocks[editing];
    const id = previous?.id ?? 's-'+crypto.randomUUID();
    // The DOM normalizes CRLF inside textareas. Keep original line endings for unchanged text.
    const text = previous && previous.text.replace(/\r\n?/g,'\n')===body.value ? previous.text : body.value;
    const block = {id, title:input('title').value, text, priority:Number(priority.value),
      mode:/** @type {Block['mode']} */ (mode.value)};
    const index = editing===-1 ? blocks.length : editing;
    blocks[index] = block;
    commit({...state.project,blocks},state.source==='Empty project'?'Untitled project':state.source);
    editor.close();
    get('entries').querySelectorAll('button')[index]?.focus();
  } catch (error) {notice('edit-error',explain(error));}
});

button('open').addEventListener('click',()=>file.click());
file.addEventListener('change',async()=>{
  const selected = file.files?.[0];
  if (!selected) return;
  file.value = '';
  try {
    if (selected.size > MAX_INPUT) throw new InputError('Choose a JSON file up to 2 MiB.');
    commit(decodeProject(await selected.arrayBuffer()),selected.name);
  } catch (error) {notice('error',explain(error));}
});

/** @param {string} name @param {string} type @param {string} text */
function download(name,type,text) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([text],{type}));
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
}
button('save').addEventListener('click',()=>{
  download('context.json','application/json',JSON.stringify(state.project));
  dirty = false;
});
button('download').addEventListener('click',()=>{
  if (output.textContent) download('context.md','text/markdown;charset=utf-8',output.textContent);
});
button('copy').addEventListener('click',async()=>{
  if (!output.textContent) return;
  try {
    await navigator.clipboard.writeText(output.textContent);
    feedback.textContent = 'Copied Markdown. For exact file bytes, use Save .md.';
  } catch {
    const selection = window.getSelection();
    const contents = document.createRange();
    contents.selectNodeContents(output);
    selection?.removeAllRanges();
    selection?.addRange(contents);
    feedback.textContent = 'Clipboard unavailable. Copy the selected text or use Save .md.';
  }
});
window.addEventListener('beforeunload',event=>{
  if (dirty || (editor.open && draft()!==initialDraft)) {event.preventDefault();event.returnValue=true;}
});

button('sample').disabled = true;
refresh();
try {
  const response = await fetch('example.json');
  if (!response.ok) throw new Error();
  sample = decodeProject(await response.arrayBuffer());
  button('sample').disabled = false;
  if (!dirty && !history.length && !editor.open) {
    state = {project:sample,source:'Sample · Library hold policy'};
    refresh();
  }
} catch {
  notice('error','Sample unavailable. Add a section or load your own project.');
}

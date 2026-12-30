import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {bytes, markdown, validate, pack, readProject, decodeProject, InputError, MAX_BYTES, MAX_INPUT} from '../docs/pack.mjs';

const section = (id, text = 'x', priority = 1, mode = 'auto') =>
  ({id, title:'T', text, priority, mode});
const ids = result => result.sections.filter(s=>s.include).map(s=>s.id);
const sample = readProject(readFileSync(new URL('../docs/example.json', import.meta.url),'utf8'));

test('the example fits the request, policy, proposed code and existing test', () => {
  const result = pack(sample);
  assert.deepEqual(ids(result), ['task','rule','code','test']);
  assert.equal(result.used,461);
  assert.equal(result.required,108);
  assert.equal(result.score,18);
  assert.equal(Buffer.byteLength(result.output),461);
  assert.deepEqual(result.sections.map(s=>s.reason),
    ['pinned','selected','selected','selected','omitted','omitted']);
});

test('UTF-8 accounting includes the heading, emoji, CRLF and final blank line', () => {
  const block = {...section('a','🍵\r\ne\u0301'), title:'茶'};
  const expected = '## 茶\n🍵\r\ne\u0301\n\n';
  assert.equal(markdown(block),expected);
  assert.equal(bytes(expected),18);
  assert.equal(pack({limit:17, blocks:[block]}).output,'');
  assert.equal(pack({limit:18, blocks:[block]}).output,expected);
});

test('mandatory material consumes space first and stays in input order', () => {
  const blocks = [section('a','x',5), section('b','x',3), section('c','x',1,'pin')];
  assert.deepEqual(ids(pack({limit:16, blocks})),['a','c']);
  assert.deepEqual(ids(pack({limit:8, blocks})),['c']);
});

test('an overrun blocks all output, even if one pin fits', () => {
  const blocks = [section('a','1',1,'pin'), section('b','2',1,'pin'),
    section('c','3',5), section('d','4',5,'skip')];
  const result = pack({limit:15,blocks});
  assert.deepEqual([result.used,result.required,result.shortfall,result.score,result.output], [0,16,1,0,'']);
  assert.deepEqual(result.sections.map(s=>s.reason),['blocked','blocked','blocked','skipped']);
});

test('two medium sections can beat a single high-priority section', () => {
  const blocks = [section('big','123456789',5), section('a','a',3), section('b','b',3)];
  assert.deepEqual(ids(pack({limit:16,blocks})),['a','b']);
});

test('a tie favors lower cost and then earlier input positions across 64 bits', () => {
  const blocks = [section('large','xx',5), section('small','x',5),
    ...Array.from({length:118},(_,i)=>section('n'+i,'x',5))];
  assert.deepEqual(ids(pack({limit:9,blocks})),['small']);
  assert.equal(ids(pack({limit:MAX_BYTES,blocks})).length,120);
});

test('skipped sections stay out even with spare space', () => {
  const run = pack({limit:1000, blocks:[section('a','x',5,'skip')]});
  assert.deepEqual(run.sections,[{id:'a',size:8,include:false,reason:'skipped'}]);
  assert.equal(run.used,0);
});

test('zero budgets and empty documents are legal', () => {
  for (const blocks of [[],[section('s')]]) {
    assert.equal(pack({limit:0,blocks}).output,'');
    assert.equal(pack({limit:0,blocks}).shortfall,0);
  }
});

test('mode defaults to auto and validation does not mutate its input', () => {
  const item = Object.freeze({id:'one', title:'A', text:'never trim me  ', priority:5});
  const project = Object.freeze({limit:100,blocks:Object.freeze([item])});
  assert.equal(readProject('\ufeff'+JSON.stringify(project)).blocks[0].mode,'auto');
  assert.equal(pack(project).output,'## A\nnever trim me  \n\n');
  assert.equal(item.mode,undefined);
});

test('every file reader accepts just one initial UTF-8 BOM and rejects C1 controls in titles', () => {
  const json = JSON.stringify(sample);
  for (const prefix of ['', '\ufeff']) assert.deepEqual(decodeProject(Buffer.from(prefix+json)),sample);
  assert.throws(()=>decodeProject(Buffer.from('\ufeff\ufeff'+json)),InputError);
  for (const title of ['X\u0085Y','X\u009bY']) {
    const blocks = [{...section('x'),title}];
    assert.throws(()=>validate({blocks,limit:20}),/single-line/);
  }
});

test('input errors do not leak content or accept malformed sections', () => {
  for (const value of [null,{},[],false,{...sample, other:1},
    ...[-1,1.1,NaN,'1',Infinity,MAX_BYTES+1].map(limit=>({limit,blocks:[]})),
    {limit:10,blocks:[section('x'),section('x')]}, {limit:1, blocks:Array(121)}]) {
    assert.throws(()=>validate(value),InputError);
  }
  for (const invalid of [{title:'hi\n'}, {title:' '}, {title:'X'.repeat(121)}, {id:'user/name'},
    {id:''},{id:'a'.repeat(49)}, {text:'  '}, {text:'\uD800'}, {text:'\x1b[2J'},
    {priority:0},{priority:6},{priority:1.5},{priority:'5'}, {mode:'must'},{enabled:true}]) {
    assert.throws(()=>pack({limit:100,blocks:[{...section('ok'),...invalid}]}), InputError);
  }
  assert.throws(()=>readProject('sensitive contents'), e=>e instanceof InputError && !e.message.includes('sensitive'));
});

test('both raw input and the normalized export fit the JSON size limit', () => {
  assert.throws(()=>readProject(' '.repeat(MAX_INPUT+1)), /2 MiB/);
  assert.throws(()=>readProject('茶'.repeat(700000)), /2 MiB/);
  assert.throws(()=>validate({limit:0,blocks:[section('x','x'.repeat(MAX_INPUT))]}), /2 MiB/);
  assert.throws(()=>validate({limit:0,blocks:[section('x','x'+'\n'.repeat(MAX_INPUT/2))]}), /2 MiB/);
});

test('the largest editable project survives mode and limit changes', () => {
  const block = section('a','X',1,'auto');
  const wide = {limit:MAX_BYTES,blocks:[block]};
  const space = MAX_INPUT - Buffer.byteLength(JSON.stringify(wide));
  block.text += 'x'.repeat(space);
  assert.equal(Buffer.byteLength(JSON.stringify(wide)),MAX_INPUT);
  const narrow = {limit:0,blocks:[{...block,mode:'pin'}]};
  assert.equal(pack(readProject(JSON.stringify(narrow))).shortfall,space+8);
  assert.deepEqual(validate(wide),wide);
  narrow.blocks[0].text += 'x';
  assert.throws(()=>validate(narrow),/2 MiB/);
});

// Independent small-instance oracle. Compare all subsets, including impossible ones.
function enumerate({blocks,limit}) {
  let best;
  for (let bits=0; bits<2**blocks.length; bits++) {
    const flags = bits.toString(2).padStart(blocks.length,'0');
    if (blocks.some((b,i)=> (b.mode==='pin' && flags[i]==='0') || (b.mode==='skip' && flags[i]==='1'))) continue;
    const included = blocks.filter((_,i)=>flags[i]==='1');
    const size = included.reduce((sum,b)=>sum+Buffer.byteLength('## '+b.title+'\n'+b.text+'\n\n'),0);
    const score = included.reduce((sum,b)=>sum+b.priority,0);
    if (size <= limit && (!best || score>best.score || (score===best.score &&
        (size<best.size || (size===best.size && bits>best.bits))))) {
      best = {score, size, bits, included:included.map(b=>b.id)};
    }
  }
  return best;
}

test('300 seeded cases match exhaustive subset enumeration', () => {
  let seed = 42;
  const int = n => {seed = (Math.imul(seed,1664525)+1013904223)>>>0; return Math.floor(seed*n/2**32);};
  for (let trial=0; trial<300; trial++) {
    const project = {limit:int(130), blocks:Array.from({length:1+int(9)},(_,i)=>
      section('b'+i,['🍵','a','茶'][int(3)].repeat(1+int(7)),1+int(5),['pin','skip','auto','auto','auto'][int(5)]))};
    const oracle = enumerate(project);
    const result = pack(project);
    assert.equal(!result.shortfall,Boolean(oracle));
    assert.deepEqual(ids(result),oracle?.included ?? []);
    assert.equal(result.used,Buffer.byteLength(result.output));
    assert.equal(result.used,oracle?.size ?? 0);
    assert.equal(result.score,oracle?.score ?? 0);
  }
});

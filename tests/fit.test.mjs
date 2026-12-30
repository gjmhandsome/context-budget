import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bytes, fit, markdown, pack, MAX_BYTES, InputError } from '../docs/pack.mjs';

const section = (id, text, priority, mode='auto') => ({id,title:id,text,priority,mode});
const chosen = result => result.sections.filter(s=>s.include).map(s=>s.id);
const diff = (from,to) => ({
  added:to.filter(id=>!from.includes(id)),
  removed:from.filter(id=>!to.includes(id)),
});

test('a section can fit, disappear and reappear as the budget rises', () => {
  const blocks = [section('A','x',1),section('B','xx',5)];
  assert.deepEqual(fit({blocks,limit:0},'A').next,{limit:8,extra:8,added:['A'],removed:[]});
  assert.deepEqual(fit({blocks,limit:8},'A').next,{limit:8,extra:0,added:[],removed:[]});
  const result = fit({blocks,limit:9},'A');
  assert.deepEqual(result.next,{limit:17,extra:8,added:['A'],removed:[]});
  assert.deepEqual(result.pin.changes,{added:['A'],removed:['B']});
});

test('exact ties keep input order, skipped items can only be forced in by a mode change', () => {
  const blocks = [section('a','茶',3),section('b','茶',3),section('c','茶',5,'skip')];
  const project = {blocks,limit:10};
  assert.equal(fit(project,'b').next.limit,20);
  assert.equal(fit(project,'c').next,null);
  assert.deepEqual(fit(project,'c').pin.changes,{added:['c'],removed:['a']});
  assert.throws(()=>fit(project,'missing'),InputError);
});

test('a solution must stay within the editor limit even when an input is larger', () => {
  const blocks = [section('A','x'.repeat(MAX_BYTES-7),5),section('B','y',3,'pin')];
  assert.equal(fit({blocks,limit:0},'A').next,null);
  assert.equal(fit({blocks,limit:MAX_BYTES},'A').pin.shortfall,8);
  assert.equal(fit({blocks:blocks.slice(0,1),limit:0},'A').next.limit,MAX_BYTES);
  blocks[0].mode = 'pin';
  assert.equal(fit({blocks,limit:0},'B').next,null);
  assert.equal(fit({blocks,limit:0},'A').pin.changes,null);
});

test('first fit and both changes agree with trying every byte on 120 seeded projects', () => {
  let state = 17;
  const draw = n => {
    state = (Math.imul(1664525,state)+1013904223)>>>0;
    return Math.floor(state/2**32*n);
  };
  for (let i=0;i<120;i++) {
    const blocks = Array.from({length:1+draw(7)},(_,index) =>
      section(String(index),['x','🍵','你','\r\nz'][draw(4)].repeat(1+draw(4)),1+draw(5),
        ['pin','skip','auto','auto','auto'][draw(5)]));
    const total = blocks.reduce((n,b)=>n+bytes(markdown(b)),0);
    const limit = draw(total+1);
    const project = {blocks,limit};
    const copy = structuredClone(project);
    const every = Array.from({length:total-limit+1},(_,extra)=>chosen(pack({blocks,limit:limit+extra})));
    const initial = every[0];
    for (const {id} of blocks) {
      const result = fit(project,id);
      assert.equal(result.included,initial.includes(id));
      const extra = every.findIndex(selected=>selected.includes(id));
      assert.deepEqual(result.next,extra<0 ? null : {limit:limit+extra,extra,...diff(initial,every[extra])});
      const p = pack({limit,blocks:blocks.map(b=>b.id===id?{...b,mode:'pin'}:b)});
      assert.deepEqual(result.pin,{
        required:p.required,shortfall:p.shortfall,changes:p.shortfall ? null : diff(initial,chosen(p)),
      });
    }
    assert.deepEqual(project,copy);
  }
});

#!/usr/bin/env node
import {open, stat} from 'node:fs/promises';
import {parseArgs} from 'node:util';
import {InputError, MAX_INPUT, decodeProject, fit, pack} from './docs/pack.mjs';

const usage = 'Usage: node cli.mjs <project.json> [--limit BYTES] [--report | --fit ID]';

process.stderr.on('error',()=>{ process.exitCode = 2; });
process.stdout.on('error',()=>{
  process.exitCode = 2;
  process.stderr.write('Cannot write the output.\n');
});

function options() {
  try {
    const {positionals, values, tokens} = parseArgs({
      allowPositionals:true, tokens:true, options:{
        limit:{type:'string'}, report:{type:'boolean'}, fit:{type:'string'}
      }
    });
    const [file] = positionals;
    if (!file || positionals.length !== 1 || (values.limit !== undefined && !/^\d+$/.test(values.limit))
      || (values.fit !== undefined && (values.report || !values.fit))
      || tokens.filter(t=>t.kind==='option').length !== Object.keys(values).length) {
      throw new InputError(usage);
    }
    return {file, limit:values.limit === undefined ? undefined : Number(values.limit), report:values.report, target:values.fit};
  } catch {
    throw new InputError(usage);
  }
}

/** @param {string} file */
async function load(file) {
  if (!(await stat(file)).isFile()) throw new InputError('Choose a regular JSON file.');
  const handle = await open(file,'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > MAX_INPUT) throw new InputError('Choose a regular JSON file up to 2 MiB.');
    const buffer = Buffer.alloc(MAX_INPUT+1);
    let length = 0;
    while (length < buffer.length) {
      const {bytesRead} = await handle.read(buffer,length,buffer.length-length,null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    return decodeProject(buffer.subarray(0,length));
  } finally {
    await handle.close();
  }
}

try {
  const {file,limit,report,target} = options();
  const project = await load(file);
  const active = {...project, limit:limit ?? project.limit};
  if (target !== undefined) {
    process.stdout.write(JSON.stringify(fit(active,target),null,2)+'\n');
  } else {
    const {output,...summary} = pack(active);
    if (report) process.stdout.write(JSON.stringify(summary,null,2)+'\n');
    else if (summary.shortfall) console.error('Pinned sections exceed the limit by '+summary.shortfall+' bytes.');
    else process.stdout.write(output);
    if (summary.shortfall) process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof InputError ? error.message : 'Cannot read the project file.');
  process.exitCode = 2;
}

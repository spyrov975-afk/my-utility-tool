#!/usr/bin/env node
import { capture, verify, formatMarkdown, defaultReceiptPath, assertOutputPath } from '../src/index.js';
import { readFile, writeFile, lstat, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const help=`TreeClasp 0.1.0 — local Git change evidence\n\n  treeclasp capture [--out PATH] [--timeout MS] [--label TEXT] [--paths] [-- COMMAND ARG...]\n  treeclasp verify [PATH] [--json]\n  treeclasp show [PATH]\n\nDefault receipt: inside Git's metadata directory. No output or argv from checks is recorded.\nExit codes: 0 success, 1 failed check or stale snapshot, 2 usage/error/changed during check.\n`;
async function read(p){const s=await lstat(p);if(!s.isFile()||s.size>16*1024*1024)throw new Error('Receipt must be a regular file under 16 MiB');return JSON.parse(await readFile(p,'utf8'));}
async function save(p,r){try{const previous=await read(p);if(previous.schema!=='treeclasp/v1')throw new Error('Refusing to overwrite a non-receipt file');}catch(e){if(e.code!=='ENOENT')throw e;}const tmp=path.join(path.dirname(p),`.treeclasp-${randomUUID()}.tmp`);try{await writeFile(tmp,JSON.stringify(r,null,2)+'\n',{flag:'wx',mode:0o600});await rename(tmp,p);}finally{await unlink(tmp).catch(()=>{});}}
async function main(args){
 const [verb,...rest]=args;if(!verb||verb==='--help'||verb==='-h'){console.log(help);return;}
 if(verb==='--version'){console.log('0.1.0');return;}
 if(verb==='capture'){
  const sep=rest.indexOf('--'),flags=sep===-1?rest:rest.slice(0,sep),argv=sep===-1?undefined:rest.slice(sep+1);
  if(argv&&!argv.length)throw new Error('Expected command after --');let out, timeoutMs,label,includePaths=false;
  for(let i=0;i<flags.length;i++){const flag=flags[i];if(flag==='--paths'){includePaths=true;continue;}const v=flags[++i];if(v===undefined)throw new Error('Missing option value');if(flag==='--out')out=v;else if(flag==='--timeout')timeoutMs=Number(v);else if(flag==='--label'){if(v.length>200)throw new Error('Label must be under 200 characters');label=v;}else throw new Error('Unknown option');}
  const p=path.resolve(out??defaultReceiptPath());await assertOutputPath(p);const r=await capture({argv,timeoutMs,label,includePaths});await save(p,r);
  const v=await verify(r);if(!v.fresh){console.error('Receipt saved, but snapshot is stale (choose --out outside the worktree or a Git-ignored path).');process.exitCode=2;return;}
  console.log(`Receipt saved: ${p}\n${formatMarkdown(r)}`);
  if(r.check){if(!r.check.stable)process.exitCode=2;else if(r.check.exitCode!==0||r.check.timedOut||r.check.error)process.exitCode=1;}
 }else if(verb==='verify'||verb==='show'){
  const json=rest.includes('--json');const names=rest.filter(a=>a!=='--json');if(names.length>1||names.some(a=>a.startsWith('--'))||verb==='show'&&json)throw new Error('Invalid arguments');
  const r=await read(names[0]??defaultReceiptPath());if(verb==='show'){console.log(formatMarkdown(r));return;}
  const v=await verify(r);console.log(json?JSON.stringify(v,null,2):v.fresh?'FRESH — HEAD, index and worktree match. Not a proof of check execution.':`STALE — changed: ${v.differences.join(', ')}`);if(!json&&v.changedPaths?.length) for(const item of v.changedPaths)console.log(`  ${item.kind}: ${JSON.stringify(item.path)}`);if(!v.fresh)process.exitCode=1;
 }else throw new Error('Unknown command; run treeclasp --help');
}
main(process.argv.slice(2)).catch(e=>{console.error(`treeclasp: ${e.message}`);process.exitCode=2;});

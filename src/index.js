import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readlink, realpath } from 'node:fs/promises';
import path from 'node:path';
import { TextDecoder } from 'node:util';

export const SCHEMA = 'treeclasp/v1';
const MAX_GIT = 32 * 1024 * 1024;
const MAX_FILE = 100 * 1024 * 1024;
const MAX_TOTAL = 512 * 1024 * 1024;
const MAX_PATHS = 50000;
const utf8 = new TextDecoder('utf-8', {fatal:true});
const sha = x => createHash('sha256').update(x).digest('hex');
const hashJSON = x => sha(JSON.stringify(x));
function git(cwd,args,optional=false) {
  try { return execFileSync('git',['-C',cwd,'-c','core.quotepath=false',...args],{maxBuffer:MAX_GIT,timeout:30000,stdio:['ignore','pipe','pipe'],windowsHide:true,env:{...process.env,GIT_OPTIONAL_LOCKS:'0'}}); }
  catch(e) { if (optional && e.status===1 && !e.signal) return null; throw new Error(`git ${args[0]} failed (${e.code ?? e.status ?? 'unknown'}); use a readable non-bare Git worktree`); }
}
function decode(b) { try { return utf8.decode(b); } catch {throw new Error('Repository contains paths that are not valid UTF-8');} }
function nul(b) { return decode(b).split('\0').filter(Boolean); }
export function repositoryRoot(cwd=process.cwd()) { return decode(git(cwd,['rev-parse','--show-toplevel'])).replace(/\r?\n$/,''); }
export function defaultReceiptPath(cwd=process.cwd()) { return decode(git(cwd,['rev-parse','--path-format=absolute','--git-path','treeclasp.json'])).replace(/\r?\n$/,''); }
/** Require the explicit output to be outside the worktree, ignored, or the default Git metadata path. */
export async function assertOutputPath(output,cwd=process.cwd()) {
  const root=await realpath(repositoryRoot(cwd));
  const resolved=path.join(await realpath(path.dirname(output)),path.basename(output));
  const defaultPath=defaultReceiptPath(cwd);
  const canonicalDefault=path.join(await realpath(path.dirname(defaultPath)),path.basename(defaultPath));
  if(resolved===canonicalDefault)return;
  const relative=path.relative(root,resolved);
  if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))return;
  if(!git(root,['check-ignore','-q','--',relative],true))throw new Error('Choose an output outside the worktree, the default Git metadata path, or a Git-ignored path');
}
const badSegment = p => p === '' || p === '.' || p === '..';
function safePath(root,p) {
  if(path.isAbsolute(p) || p.split('/').some(badSegment) || (process.platform==='win32' && /[\\:]/.test(p))) throw new Error('Unsafe repository path');
  return path.join(root,...p.split('/'));
}
async function safeParent(root,p) {
  let current=root;
  for (const segment of p.split('/').slice(0,-1)) {
    current=path.join(current,segment);
    try {const s=await lstat(current); if(s.isSymbolicLink() || !s.isDirectory()) return false;} catch(e){if(e.code==='ENOENT'||e.code==='ENOTDIR')return false; throw e;}
  }
  return true;
}
function sameStat(a,b) { return a.dev===b.dev && a.ino===b.ino && a.size===b.size && a.mtimeMs===b.mtimeMs && a.ctimeMs===b.ctimeMs && a.mode===b.mode; }
async function inspect(root,p,budget) {
  const f=safePath(root,p);
  if(!await safeParent(root,p)) return [p,'missing'];
  let s;
  try{s=await lstat(f);}catch(e){if(e.code==='ENOENT'||e.code==='ENOTDIR')return [p,'missing'];throw e;}
  if(s.isSymbolicLink()) { const target=await readlink(f,{encoding:'buffer'}); if(!sameStat(s,await lstat(f)))throw new Error('Repository changed while reading a symlink'); return [p,'symlink',sha(target)]; }
  if(!s.isFile()) {if(s.isDirectory())throw new Error('Nested repository or directory replacing a tracked file is not supported'); throw new Error('Unsupported special file in snapshot');}
  if(s.size>MAX_FILE || budget.bytes+s.size>MAX_TOTAL) throw new Error('Snapshot exceeds safety limits (100 MiB/file, 512 MiB total)');
  budget.bytes+=s.size;
  const fh=await open(f,constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    if(!sameStat(s,await fh.stat()))throw new Error('Repository changed while opening a file');
    // Reject a parent link swap detected after opening. This is not a sandbox against an adversarial concurrent writer.
    if(!await safeParent(root,p)) throw new Error('Repository changed while opening a file');
    const h=createHash('sha256'); let seen=0;
    for await (const chunk of fh.createReadStream({autoClose:false})) {seen+=chunk.length;if(seen>s.size)throw new Error('File grew while hashing');h.update(chunk);}
    if(seen!==s.size || !sameStat(s,await fh.stat()) || !sameStat(s,await lstat(f)))throw new Error('Repository changed while hashing a file');
    return [p,'file',s.mode & 0o111 ? 1:0,s.size,h.digest('hex')];
  } finally {await fh.close();}
}
function metadata(root) {
  const head=git(root,['rev-parse','--verify','--quiet','HEAD'],true);
  const index=git(root,['ls-files','--stage','-z']);
  if(nul(index).some(x=>/^160000 /.test(x)))throw new Error('Submodules are not supported in v0.1; refusing an incomplete snapshot');
  const tracked=nul(git(root,['ls-files','--cached','-z']));
  const untracked=nul(git(root,['ls-files','--others','--exclude-standard','-z']));
  const paths=[...new Set([...tracked,...untracked])].sort();
  if(paths.length>MAX_PATHS)throw new Error('Snapshot exceeds 50,000 paths');
  let changed=[];
  if(head) changed=nul(git(root,['diff','--no-ext-diff','--no-textconv','--name-only','--no-renames','-z','HEAD','--'])); else changed=tracked;
  // Also report staged changes even if the working file reverts them.
  const staged=nul(git(root,['diff','--no-ext-diff','--no-textconv','--cached','--name-only','--no-renames','-z','--']));
  changed=[...new Set([...changed,...staged,...untracked])].sort();
  return {head:head?decode(head).trim():null,index:sha(index),paths,changed};
}
/** Hash file bytes, Git index entries and HEAD, without storing content in the returned receipt. */
export async function snapshot(cwd=process.cwd(), {includePaths=false}={}) {
  const root=await realpath(repositoryRoot(cwd));
  const before=metadata(root), records=[],budget={bytes:0};
  for(const p of before.paths)records.push(await inspect(root,p,budget));
  const after=metadata(root);
  if(JSON.stringify(before)!==JSON.stringify(after))throw new Error('Git metadata changed during snapshot; retry in a quiet worktree');
  const tree=hashJSON(records);
  return {head:before.head,index:before.index,tree,digest:hashJSON([before.head,before.index,tree]),paths:records.length,changed:before.changed.length,...(includePaths?{manifest:records}:{})};
}
export function runCheck(argv,{cwd=process.cwd(),timeoutMs=120000}={}) {
  if(!Array.isArray(argv)||!argv.length||argv.some(x=>typeof x!=='string'||x.includes('\0')))throw new Error('Check must be an explicit argv array');
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>3600000)throw new Error('Timeout must be 1–3600000 ms');
  return new Promise(resolve=>{
    const start=Date.now();let timedOut=false, settled=false,timer,killTimer;
    const finish=(exitCode,signal,error)=>{if(settled)return;settled=true;clearTimeout(timer);clearTimeout(killTimer);resolve({exitCode,signal,error,timedOut,durationMs:Date.now()-start});};
    let child;
    try {child=spawn(argv[0],argv.slice(1),{cwd,stdio:'ignore',shell:false,windowsHide:true});} catch {finish(null,null,'spawn failed');return;}
    child.on('error',e=>finish(null,null,e.code==='ENOENT'?'executable not found':'spawn failed'));
    child.on('close',(code,signal)=>finish(code,signal,null));
    timer=setTimeout(()=>{timedOut=true;child.kill('SIGTERM');killTimer=setTimeout(()=>{child.kill('SIGKILL');finish(null,'SIGKILL','check timed out');},2000);},timeoutMs);
  });
}
export async function capture({cwd=process.cwd(),argv,timeoutMs,label,includePaths=false}={}) {
  const before=await snapshot(cwd,{includePaths});
  const check=argv?.length?await runCheck(argv,{cwd,timeoutMs}):null;
  const after=check?await snapshot(cwd,{includePaths}):before;
  return {schema:SCHEMA,createdAt:new Date().toISOString(),snapshot:after,check:check?{...check,stable:before.digest===after.digest,...(label?{label}:{} )}:null};
}
function validDigest(v){return typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);}
function validate(r){
  const s=r?.snapshot;
  if(r?.schema!==SCHEMA||!s||!(s.head===null||typeof s.head==='string'&&/^[a-f0-9]{40,64}$/.test(s.head))||!['index','tree','digest'].every(k=>validDigest(s[k]))||s.digest!==hashJSON([s.head,s.index,s.tree])||!Number.isSafeInteger(s.paths)||s.paths<0||!Number.isSafeInteger(s.changed)||s.changed<0)throw new Error('Invalid or unsupported receipt');
  if(s.manifest!==undefined && (!Array.isArray(s.manifest)||s.manifest.length!==s.paths||s.manifest.length>MAX_PATHS||s.manifest.some(x=>!Array.isArray(x)||typeof x[0]!=='string')||new Set(s.manifest.map(x=>x[0])).size!==s.paths||hashJSON(s.manifest)!==s.tree))throw new Error('Invalid receipt manifest');
}
export async function verify(receipt,{cwd=process.cwd()}={}) {
  validate(receipt);const old=receipt.snapshot;const current=await snapshot(cwd,{includePaths:old.manifest!==undefined});
  const differences=['head','index','tree'].filter(k=>old[k]!==current[k]);
  let changedPaths;
  if(old.manifest){const before=new Map(old.manifest.map(x=>[x[0],JSON.stringify(x)])),after=new Map(current.manifest.map(x=>[x[0],JSON.stringify(x)]));changedPaths=[...new Set([...before.keys(),...after.keys()])].sort().filter(p=>before.get(p)!==after.get(p)).map(p=>({path:p,kind:!before.has(p)?'added':!after.has(p)?'removed':'modified'}));}
  return {fresh:differences.length===0,differences,...(changedPaths?{changedPaths}:{}),current};
}
export function formatMarkdown(receipt) {
  validate(receipt);const s=receipt.snapshot,c=receipt.check;
  const check=c?c.timedOut?'timed out':c.error?'could not run':c.exitCode===0?'passed':'failed':'not run';
  return `# TreeClasp\n\n| Field | Value |\n|---|---|\n| Captured | ${receipt.createdAt?.replace(/[^0-9T:.Z-]/g,'')||'unknown'} |\n| HEAD | \`${s.head??'unborn'}\` |\n| Changed paths | ${s.changed} |\n| Paths scanned | ${s.paths} |\n| Snapshot SHA-256 | \`${s.digest}\` |\n| Optional check | ${check} |\n| Snapshot stable across check | ${c?c.stable===true?'yes':'no':'not applicable'} |\n\nLocal unsigned receipt; freshness does not prove that a check ran or passed.\n`;
}

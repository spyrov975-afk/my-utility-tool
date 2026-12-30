import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { capture, verify, formatMarkdown } from '../src/index.js';
const cwd=await mkdtemp(path.join(tmpdir(),'treeclasp-demo-'));
try {
 const git=(...args)=>execFileSync('git',args,{cwd,stdio:'ignore'});
 git('init','-q');git('config','user.name','TreeClasp demo');git('config','user.email','demo@example.invalid');
 await writeFile(path.join(cwd,'math.js'),'module.exports = (a,b) => a+b;\n');git('add','math.js');git('commit','-qm','baseline');
 const receipt=await capture({cwd,argv:[process.execPath,'-e','if(require("./math.js")(2,3)!==5)process.exit(1)']});
 console.log(formatMarkdown(receipt));
 console.log('Before edit:',(await verify(receipt,{cwd})).fresh?'FRESH':'STALE');
 await writeFile(path.join(cwd,'math.js'),'module.exports = (a,b) => a-b;\n');
 const result=await verify(receipt,{cwd});console.log('After edit:',result.fresh?'FRESH':'STALE',result.differences.join(', '));
 if(receipt.check.exitCode!==0||!receipt.check.stable||result.fresh)process.exitCode=1;
}finally{await rm(cwd,{recursive:true,force:true});}

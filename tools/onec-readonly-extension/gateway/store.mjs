import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { page, hash, fail } from './model.mjs';
const safe = x => typeof x==='string' && /^[a-zA-Z0-9_-]{1,80}$/.test(x) ? x : fail('invalid_identifier');
const read = async p => {try{return JSON.parse(await readFile(p,'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}};
const atomic = async (p,x) => {const t=p+'.'+randomUUID()+'.tmp';try{await writeFile(t,JSON.stringify(x),{flag:'wx',mode:0o600});await rename(t,p);}finally{await rm(t,{force:true});}};
export class Store {
  constructor(directory){this.directory=directory;this.queue=Promise.resolve();}
  serial(fn){const p=this.queue.then(fn);this.queue=p.catch(()=>{});return p;}
  async root(scope){const p=join(this.directory,safe(scope));await mkdir(p,{recursive:true,mode:0o700});return p;}
  async begin(scope,runId,startedAt){return this.serial(async()=>{
    const root=await this.root(scope);safe(runId);
    if(typeof startedAt!=='string'||!startedAt.endsWith('Z')||!Number.isFinite(Date.parse(startedAt))||Date.parse(startedAt)>Date.now()+300000)fail('invalid_time');
    const path=join(root,runId+'.run.json');const old=await read(path);
    if(old){if(old.startedAt!==startedAt)fail('run_conflict');return {runId,duplicate:true};}
    await atomic(path,{runId,startedAt,pages:[],committed:false});return {runId,duplicate:false};
  });}
  async put(scope,runId,raw){return this.serial(async()=>{
    const root=await this.root(scope);const path=join(root,safe(runId)+'.run.json');const run=await read(path);if(!run)fail('unknown_run');
    const p=page(raw),digest=hash(p);
    if(p.index<run.pages.length){if(hash(run.pages[p.index])!==digest)fail('page_conflict');return {index:p.index,digest,duplicate:true};}
    if(run.committed||p.index!==run.pages.length)fail('out_of_order');
    // No cross-page duplicate may inflate the catalogue.
    const ids=new Set(run.pages.flatMap(p=>p.products.map(x=>x.id)));
    if(p.products.some(p=>ids.has(p.id)))fail('duplicate_id');
    run.pages.push(p);await atomic(path,run);return {index:p.index,digest,duplicate:false};
  });}
  async commit(scope,runId,{pageCount,productCount,finishedAt}){return this.serial(async()=>{
    const root=await this.root(scope),path=join(root,safe(runId)+'.run.json');const run=await read(path);if(!run)fail('unknown_run');
    if(!Number.isInteger(pageCount)||pageCount<1||pageCount!==run.pages.length||!Number.isInteger(productCount))fail('incomplete_run');
    if(typeof finishedAt!=='string'||!finishedAt.endsWith('Z')||!Number.isFinite(Date.parse(finishedAt))||Date.parse(finishedAt)<Date.parse(run.startedAt)||Date.parse(finishedAt)>Date.now()+300000)fail('invalid_time');
    const products=run.pages.flatMap(p=>p.products);
    if(products.length!==productCount||products.length===0)fail('empty_or_incomplete_catalog');
    const current=await read(join(root,'catalog.json'));
    if(current?.runId===runId)return {runId,productCount,duplicate:true};
    if(current && Date.parse(run.startedAt)<=Date.parse(current.startedAt))fail('older_run');
    const snapshot={version:1,connectionId:scope,runId,startedAt:run.startedAt,finishedAt,receivedAt:new Date().toISOString(),products};
    await atomic(join(root,'catalog.json'),snapshot);run.committed=true;await atomic(path,run);
    return {runId,productCount,duplicate:false};
  });}
  async catalog(scope){return read(join(await this.root(scope),'catalog.json'));}
}

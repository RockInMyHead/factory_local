import Database from 'better-sqlite3';
import {createHash}from 'node:crypto';
import {mkdir}from 'node:fs/promises';
import {join,resolve}from 'node:path';
import {pathToFileURL}from 'node:url';
import {initProductionSchema}from './production.js';

function inventorySignature(db){
 const exists=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='items'").get();
 return createHash('sha256').update(JSON.stringify(exists?db.prepare('SELECT id,company_id,quantity FROM items ORDER BY company_id,id').all():[])).digest('hex');
}
export async function migrateProduction({databasePath,auditPath,backupDir,release}){
 if(!/^[a-f0-9]{40}$/.test(release))throw new Error('Invalid release SHA');
 const directory=resolve(backupDir);await mkdir(directory,{recursive:true});
 const db=new Database(databasePath,{fileMustExist:true});
 let audit;
 try{
  audit=new Database(auditPath,{fileMustExist:true});
  const backupMain=join(directory,`warehouse-before-${release}.db`),backupAudit=join(directory,`audit-before-${release}.db`);
  // SQLite's backup API produces consistent snapshots, including live WAL contents.
  await db.backup(backupMain);await audit.backup(backupAudit);
  for(const file of[backupMain,backupAudit]){
   const check=new Database(file,{readonly:true,fileMustExist:true});
   try{if(check.pragma('quick_check',{simple:true})!=='ok')throw new Error('Backup integrity check failed');}finally{check.close();}
  }
  db.transaction(()=>{
   const before=inventorySignature(db);
   const violationsBefore=JSON.stringify(db.pragma('foreign_key_check'));
   initProductionSchema(db);
   if(inventorySignature(db)!==before)throw new Error('Migration changed warehouse quantities');
   if(db.pragma('quick_check',{simple:true})!=='ok')throw new Error('Production database integrity check failed');
   if(JSON.stringify(db.pragma('foreign_key_check'))!==violationsBefore)throw new Error('Migration introduced foreign key violations');
  }).immediate();
  if(audit.pragma('quick_check',{simple:true})!=='ok')throw new Error('Audit integrity check failed');
  return{ok:true,backupMain,backupAudit};
 }finally{db.close();audit?.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const[databasePath,auditPath,backupDir,release]=process.argv.slice(2);
 migrateProduction({databasePath,auditPath,backupDir,release}).then(result=>{console.log(JSON.stringify(result));}).catch(error=>{console.error('Production migration failed:',error.message);process.exitCode=1;});
}

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const priv = path.join(__dirname, 'private');
const pgdata = path.join(priv, 'pgdata');
const configFile = path.join(priv, 'local.json');
const {Client} = require(path.join(root, 'server/node_modules/pg'));
const host = '127.0.0.1';
const xyzOnly = fs.existsSync(path.join(priv,'xyz.flag'));
const xzOnly = fs.existsSync(path.join(priv,'xz.flag'));
if (xzOnly && xyzOnly) throw Error('Use separate folders for xz.flag and xyz.flag');
const port = xyzOnly ? 5434 : 5433;
const apiPort = xyzOnly ? 3102 : 3101;
const addr = 'http://127.0.0.1:'+apiPort;
const localPlanKey = tagId => process.env.UWB_PLAN_KEY ?? (xyzOnly ? 'uwb_bench_xyz_'+tagId+':0' : undefined);
const pgBin = process.env.UWB_PG_BIN || path.join(__dirname,'pg/native/bin');
const bin = tool => path.join(pgBin, tool+'.exe');
const secret = (n=32) => crypto.randomBytes(n).toString('hex');
const store = (file, obj) => fs.writeFileSync(file, JSON.stringify(obj,null,2)+'\n', {flag:'wx',mode:0o600});
function config() {
  return JSON.parse(fs.readFileSync(configFile, 'utf8'));
}
function pgCall(command, args) {
  return execFileSync(bin(command),args,{cwd:__dirname,windowsHide:true,stdio:'inherit'});
}
function collectPg() {
  try {
    execFileSync(bin('pg_ctl'),['status','-D',pgdata],{stdio:'ignore',windowsHide:true});
    return true;
  } catch {return false;}
}
async function startDB() {
  if (!fs.existsSync(bin('pg_ctl')) || !fs.existsSync(bin('initdb')))
    throw Error('Set UWB_PG_BIN to the PostgreSQL bin directory before starting the bench');
  fs.mkdirSync(priv,{recursive:true,mode:0o700});
  if (!fs.existsSync(configFile)) {
    if (fs.existsSync(pgdata)) throw Error('Missing local secrets for existing cluster');
    store(configFile,{postgres:secret(),jwt:secret(52),admin:secret(),ui:secret(10),
      test:secret(16),device:secret(18)});
  }
  const cfg = config();
  if (!fs.existsSync(path.join(pgdata,'PG_VERSION'))) {
    const pwfile = path.join(priv,'pg-init-'+secret(8));
    fs.writeFileSync(pwfile, cfg.postgres+'\n', {flag:'wx',mode:0o600});
    try {
      pgCall('initdb',['-D',pgdata,'-U','sclad','--encoding=UTF8','--locale=C','--auth=scram-sha-256','--pwfile='+pwfile]);
    } finally { fs.unlinkSync(pwfile); }
  }
  if (!collectPg()) {
    pgCall('pg_ctl',['start','-D',pgdata,'-l',path.join(priv,'postgres.log'),'-o','-h 127.0.0.1 -p '+port,'-w','-t','25']);
  }
  const db = new Client({host,port,user:'sclad',database:'postgres',password:cfg.postgres,connectionTimeoutMillis:4000});
  await db.connect();
  try {
    const meta = (await db.query('SHOW data_directory')).rows[0];
    if(path.resolve(meta.data_directory).toLowerCase() !== pgdata.toLowerCase()) throw Error('Wrong cluster');
    if(!(await db.query("SELECT 1 FROM pg_database WHERE datname='sclad'")).rowCount)
      await db.query('CREATE DATABASE sclad');
    console.log('PostgreSQL ready on 127.0.0.1:'+port+', database sclad');
  } finally {await db.end();}
}
async function server() {
  const cfg = config();
  for (const k of Object.keys(process.env)) {
    if (!/^(systemroot|windir|comspec|path|pathext|temp|tmp|userprofile|localappdata|appdata|programdata|programfiles|processor_architecture|number_of_processors|username)$/i.test(k)) delete process.env[k];
  }
  Object.assign(process.env,{
    HOST:host,PORT:String(apiPort),SCLAD_UWB_XYZ_ONLY:xyzOnly?'1':'0',
    SCLAD_UWB_XZ_ONLY:xzOnly?'1':'0',PUBLIC_APP_URL:addr,STATIC_DIR:path.join(root,'dist'),
    DATABASE_URL:'postgresql://sclad:'+cfg.postgres+'@127.0.0.1:'+port+'/sclad',
    JWT_SECRET:cfg.jwt,SCLAD_LOCAL_ADMIN_PASSWORD:cfg.admin,
    DB_PATH:path.join(priv,'storage','warehouse.db'),BACKUP_DIR:path.join(priv,'backups'),
    OPENCLAW_MEMORY_DIR:path.join(priv,'memory'),ONBOARDING_EMAIL_ENABLED:'false'
  });
  const {pathToFileURL} = require('node:url');
  const standPath = path.join(priv, 'uwb.json');
  if (fs.existsSync(standPath)) {
    const {device,ip,tagId,companyId} = JSON.parse(fs.readFileSync(standPath,'utf8'));
    if (!/^[0-9A-F]{12}$/.test(device)) throw Error('Invalid UWB device ID');
    const keyPath = path.join(process.env.LOCALAPPDATA,'UwbRoom',device+'.key');
    if (fs.existsSync(keyPath)) {
      if (fs.existsSync(path.join(priv,'share-tag.flag'))) process.env.SCLAD_UWB_SHARED_PORT=String(43500+tagId);
      process.env.SCLAD_UWB_SIGNED_TAG = JSON.stringify({device,ip,tagId,companyId,keyPath});
    } else console.warn('UWB disabled: no local pairing for this Windows user');
  }
  process.chdir(path.join(root,'server'));
  await import(pathToFileURL(path.join(root,'server/src/index.js')).href);
}
module.exports={root,priv,host,port,addr,config,store,Client,localPlanKey,xyzOnly,xzOnly};
if(require.main===module) (async()=>{
  switch (process.argv[2]) {
    case 'db': await startDB(); break;
    case 'serve': await server(); break;
    case 'stop-db': if (collectPg()) pgCall('pg_ctl',['-D',pgdata,'stop','-m','fast','-w']); break;
    default: throw Error('Use db, serve or stop-db');
  }
})().catch(err=>{console.error(err.message);process.exitCode=1;});

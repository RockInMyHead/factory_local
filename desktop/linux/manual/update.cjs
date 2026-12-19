'use strict';
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const {spawn,spawnSync}=require('node:child_process');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const root=__dirname, resources=path.join(root,'opt/openfactory/resources');
const server=path.join(resources,'warehouse/server');
const {createRequire}=require('node:module');
const load=createRequire(path.join(server,'package.json'));
const pg=load('pg');
const db=process.env.SCLAD_UPDATE_DB, port=3417;
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const read=file=>fs.readFileSync(file,'utf8');
const fields=file=>read(file).split('\0').filter(Boolean);
const log=path.join(root,'server.log');
const hostIPs=Object.values(os.networkInterfaces()).flat().filter(n=>n.family==='IPv4'&&!n.internal).map(n=>n.address);
let origin;
async function get(url){
  return fetch(origin+url,{redirect:'error',signal:AbortSignal.timeout(3500)});
}
async function health(){
  try{
    const res=await get('/api/health');
    const h=await res.json();
    if(res.ok&&h.ok&&h.service==='smartspace-api'&&h.details.database.engine==='postgresql'&&h.details.database.database===db)return h;
  }catch{}
}
function run(cmd,args,env=process.env){
  const r=spawnSync(cmd,args,{env,stdio:['ignore','ignore','pipe']});
  check(r.status===0,'Ошибка '+cmd+'. Проверьте наличие и версию программы, свободное место и права пользователя.');
}
function alive(pid){
  try {return read('/proc/'+pid+'/stat').split(') ')[1][0]!=='Z'} catch{return false}
}
async function stop(pid){
  if(!alive(pid))return;
  process.kill(pid,'SIGTERM');
  for(let n=0;n<80&&alive(pid);n++)await sleep(250);
  check(!alive(pid),'Процесс ещё работает. Принудительная остановка не выполнялась.');
}
function launch(exe,args,env,cwd){
  const fd=fs.openSync(log,'a',0o600);
  try{
    const child=spawn('nohup',[exe,...args],{cwd,env,detached:true,stdio:['ignore',fd,fd]});
    child.on('error',()=>{});
    child.unref();
    check(child.pid,'Не удалось запустить Node.js.');
    return child.pid;
  }finally{fs.closeSync(fd)}
}
async function ready(pid){
  for(let n=0;n<80&&alive(pid);n++){
    const h=await health();
    if(h?.pid===pid)return h;
    await sleep(500);
  }
  throw Error('Сервер не прошёл проверку. Журнал '+log);
}
async function update(){
  check(process.getuid()!==0&&os.userInfo().username===process.env.SCLAD_UPDATE_USER,'Запустите от владельца склада без sudo.');
  check(db && /^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(db),'Проверьте имя базы в SCLAD_UPDATE_DB.');
  let h;
  for(const ip of ['127.0.0.1',...hostIPs]){
    origin='http://'+ip+':'+port;
    h=await health();
    if(h)break;
  }
  check(h&&Number.isInteger(h.pid),'Не найден активный PostgreSQL-склад с указанной базой на порту 3417.');
  const pid=h.pid, proc='/proc/'+pid;
  check(fs.statSync(proc).uid===process.getuid(),'Другой владелец процесса.');
  const running=fs.readlinkSync(proc+'/exe'), cwd=fs.readlinkSync(proc+'/cwd');
  const [command,...args]=fields(proc+'/cmdline');
  const exe=running==='/run/rosetta/rosetta' ? fs.realpathSync(path.resolve(cwd,command)) : running;
  check(/^node(js)?$/.test(path.basename(exe))&&fs.existsSync(exe),'Ожидался работающий Node.js.');
  const idx=args.findIndex(s=>s.endsWith('src/index.js'));
  check(idx>=0,'Не найден стандартный файл запуска склада src/index.js.');
  const entry=fs.realpathSync(path.resolve(cwd,args[idx]));
  check(entry.startsWith(os.homedir()+'/')&&entry.endsWith('/server/src/index.js'),'Расположение сервера не соответствует распакованной сборке.');
  const oldServer=path.dirname(path.dirname(entry));
  const oldEnv=Object.fromEntries(fields(proc+'/environ').map(s=>[s.slice(0,s.indexOf('=')),s.slice(s.indexOf('=')+1)]));
  const env={...oldEnv};
  const file=path.join(cwd,'.env');
  if(fs.existsSync(file))load('dotenv').populate(env,load('dotenv').parse(fs.readFileSync(file)));
  check(Number(env.PORT)===port&&env.DATABASE_URL,'Не удалось подтвердить PORT и DATABASE_URL в настройках процесса.');
  const url=new URL(env.DATABASE_URL);
  check(['postgres:','postgresql:'].includes(url.protocol)&&url.pathname==='/'+db,'Неожиданное имя базы данных.');
  const client=new pg.Client({connectionString:env.DATABASE_URL,connectionTimeoutMillis:5000});
  await client.connect();
  let before;
  try{
    const {rows}=await client.query('SELECT current_database() AS name,current_user AS role,pg_database_size(current_database())::text AS size, (select count(*) from users) AS users,(select count(*) from companies) AS companies');
    before=rows[0];
    check(before.name===db&&Number(before.users)===h.details.counts.users&&Number(before.companies)===h.details.counts.companies,'Проверка базы не прошла.');
  }finally{await client.end()}
  const conn=client.connectionParameters;
  const pgEnv={...env,PGHOST:conn.host,PGPORT:String(conn.port),PGUSER:conn.user,PGDATABASE:db,PGCONNECT_TIMEOUT:'6'};
  if(conn.password)pgEnv.PGPASSWORD=conn.password;
  for(const k of ['sslmode','sslcert','sslkey','sslrootcert'])if(url.searchParams.has(k))pgEnv['PG'+k.toUpperCase()]=url.searchParams.get(k);
  const space=fs.statfsSync(root);
  check(space.bavail*space.bsize>Number(before.size)+150*1024*1024,'Недостаточно свободного места для резервной копии.');
  const dump=path.join(root,db+'.dump');
  console.log('Проверен процесс '+pid+', база '+db+'. Создаю резервную копию…');
  run('pg_dump',['-Fc','-f',dump+'.partial','--lock-wait-timeout=15000',db],pgEnv);
  run('pg_restore',['--exit-on-error','--file=/dev/null',dump+'.partial'],pgEnv);
  fs.renameSync(dump+'.partial',dump);
  console.log('Архив прочитан и проверен. Резервная копия '+dump);
  run('openssl',['version']);run('nohup',['true']);
  const nextArgs=[...args];nextArgs[idx]=path.join(server,'src/index.js');
  const state=env.DB_PATH?path.dirname(path.resolve(cwd,env.DB_PATH)):path.join(oldServer,'data');
  const nextEnv={...env,STATIC_DIR:path.join(resources,'warehouse/dist'),SCLAD_LOCAL:'1',
    DB_PATH:env.DB_PATH||path.join(state,'warehouse.db'),TSD_DATA_DIR:env.TSD_DATA_DIR||path.join(state,'tsd'),
    TSD_INTERFACE:env.TSD_INTERFACE||'auto'};
  check((await health())?.pid===pid&&fs.readlinkSync(proc+'/exe')===running,'Процесс изменился. Переключение отменено.');
  console.log('Переключаю сервер на 1.0.14…');
  await stop(pid);
  let newPid;
  try{
    newPid=launch(process.execPath,nextArgs,nextEnv,cwd);
    const current=await ready(newPid);
    check(current.terminalApi===2,'API ТСД не запущен.');
    for(const route of ['/api/terminal/status','/api/warehouse/terminal-status','/api/terminal/sync','/api/product/print-templates','/api/warehouse/virtual-stock']){
      const res=await fetch(origin+route,{method:route.endsWith('sync')?'POST':'GET',signal:AbortSignal.timeout(5000)});
      check(res.status===401,'Проверка маршрута '+route+' не прошла.');
    }
    const verify=new pg.Client({connectionString:env.DATABASE_URL,connectionTimeoutMillis:5000});
    await verify.connect();
    try {
      await verify.query('SELECT x,y,z FROM public.employee_tracking_points LIMIT 0');
      await verify.query('SELECT user_id,company_id,revision,payload FROM public.account_print_templates LIMIT 0');
      await verify.query('SELECT code,applied_at,units_per_box,weight_kg,width_mm,depth_mm,height_mm FROM public.virtual_labels LIMIT 0');
    }finally{await verify.end()}
    check((await get('/tsd')).ok,'Не открывается страница ТСД.');
    console.log('Готово. PID '+newPid+'. Откройте '+origin+'/tsd и обновите страницу.');
    console.log('Журнал '+log);
    if(!read(log).includes('ТСД HTTPS'))console.log('Проверьте состояние порта 3443 и сертификата на странице ТСД.');
  }catch(error){
    if(newPid)await stop(newPid);
    if(!await health()){
      const restored=launch(exe,args,oldEnv,cwd);
      await ready(restored);
      console.log('Снова запущена предыдущая версия. База не перезаписывалась.');
    }
    throw error;
  }
}
update().catch(e=>{console.error('Обновление остановлено.',String(e.message).replace(/postgres(?:ql)?:\/\/\S+/gi,'[скрыто]'));process.exitCode=1});

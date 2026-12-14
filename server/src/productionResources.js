const round=n=>Math.round(n*1000)/1000;
export function initResourceSchema(db){
 db.exec(`CREATE TABLE IF NOT EXISTS production_resources(
  id INTEGER PRIMARY KEY AUTOINCREMENT,company_id INTEGER NOT NULL REFERENCES companies(id),
  center_id INTEGER NOT NULL REFERENCES production_work_centers(id),code TEXT NOT NULL,name TEXT NOT NULL,
  minutes_per_day REAL NOT NULL,active INTEGER NOT NULL DEFAULT 1,version INTEGER NOT NULL DEFAULT 1,
  UNIQUE(company_id,center_id,code));
 CREATE TABLE IF NOT EXISTS production_resource_exceptions(
  id INTEGER PRIMARY KEY AUTOINCREMENT,company_id INTEGER NOT NULL,resource_id INTEGER NOT NULL REFERENCES production_resources(id),
  date TEXT NOT NULL,available_minutes REAL NOT NULL,reason TEXT NOT NULL,UNIQUE(company_id,resource_id,date));`);
 const columns=db.pragma('table_info(production_crp_items)').map(r=>r.name);
 if(!columns.includes('resource_plan_json'))db.exec("ALTER TABLE production_crp_items ADD COLUMN resource_plan_json TEXT NOT NULL DEFAULT '[]'");
}
export function listResources(db,companyId){
 return{resources:db.prepare(`SELECT r.*,c.name work_center FROM production_resources r JOIN production_work_centers c ON c.company_id=r.company_id AND c.id=r.center_id WHERE r.company_id=? ORDER BY c.name,r.code`).all(companyId),
  exceptions:db.prepare(`SELECT e.*,r.code,c.name work_center FROM production_resource_exceptions e JOIN production_resources r ON r.id=e.resource_id AND r.company_id=e.company_id JOIN production_work_centers c ON c.company_id=r.company_id AND c.id=r.center_id WHERE e.company_id=? ORDER BY e.date DESC,e.id DESC`).all(companyId)};
}
export function saveResource(db,companyId,payload){
 return db.transaction(()=>{
  const center=db.prepare('SELECT * FROM production_work_centers WHERE company_id=? AND name=?').get(companyId,String(payload.workCenter||'').trim());
  if(!center)throw new Error('Рабочий центр не найден');
  const code=String(payload.code||'').trim().slice(0,100),name=String(payload.name||'').trim().slice(0,300),minutes=Number(payload.minutesPerDay);
  if(!code||!name||!Number.isFinite(minutes)||minutes<=0||minutes>1440)throw new Error('Укажите код, название и мощность ресурса до 1440 минут в сутки');
  const current=db.prepare('SELECT * FROM production_resources WHERE company_id=? AND center_id=? AND code=?').get(companyId,center.id,code);
  if(payload.version!==(current?.version||0))throw new Error('Ресурс изменился — обновите список');
  db.prepare(`INSERT INTO production_resources(company_id,center_id,code,name,minutes_per_day,active) VALUES(?,?,?,?,?,?)
   ON CONFLICT(company_id,center_id,code) DO UPDATE SET name=excluded.name,minutes_per_day=excluded.minutes_per_day,active=excluded.active,version=production_resources.version+1`).run(companyId,center.id,code,name,minutes,payload.active===false?0:1);
  return listResources(db,companyId);
 }).immediate();
}
export function saveResourceException(db,companyId,payload){
 return db.transaction(()=>{
 const resource=db.prepare('SELECT * FROM production_resources WHERE company_id=? AND id=?').get(companyId,Number(payload.resourceId));
 if(!resource)throw new Error('Ресурс не найден');
 const date=String(payload.date||''),parsed=new Date(date),minutes=Number(payload.availableMinutes);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==date||!Number.isFinite(minutes)||minutes<0||minutes>1440)throw new Error('Укажите дату и доступные минуты от 0 до 1440');
 const current=db.prepare('SELECT * FROM production_resource_exceptions WHERE company_id=? AND resource_id=? AND date=?').get(companyId,resource.id,date);
 if((payload.previousId??null)!==(current?.id??null)||(payload.previousMinutes??null)!==(current?.available_minutes??null)||(payload.previousReason??null)!==(current?.reason??null))throw new Error('Простой изменился — обновите календарь');
 db.prepare(`INSERT INTO production_resource_exceptions(company_id,resource_id,date,available_minutes,reason) VALUES(?,?,?,?,?)
  ON CONFLICT(company_id,resource_id,date) DO UPDATE SET available_minutes=excluded.available_minutes,reason=excluded.reason`).run(companyId,resource.id,date,minutes,String(payload.reason||'').slice(0,1000));
 return listResources(db,companyId);
 }).immediate();
}
export function resourceCalendar(db,companyId,centerName,code,start,end,excludeOrderId=null){
 const {resources,exceptions}=listResources(db,companyId);
 const resource=resources.find(r=>r.work_center===centerName&&r.code===code);
 const center=db.prepare('SELECT * FROM production_work_centers WHERE company_id=? AND name=?').get(companyId,centerName);
 const days=center?JSON.parse(center.working_days):[];
 const booked=new Map();
 for(const row of db.prepare(`SELECT s.date,SUM(s.minutes) minutes FROM production_operation_calendar_slots s
 JOIN production_order_operations op ON op.company_id=s.company_id AND op.id=s.operation_id
 JOIN production_orders o ON o.company_id=s.company_id AND o.id=s.order_id
 WHERE s.company_id=? AND op.work_center=? AND op.resource_code=? AND o.status IN ('released','in_progress') AND (? IS NULL OR o.id!=?)
 GROUP BY s.date`).all(companyId,centerName,code,excludeOrderId,excludeOrderId))booked.set(row.date,row.minutes);
 let backlog=[...booked].filter(([d])=>d<start).reduce((s,[,n])=>s+n,0);
 const daily=[];
 for(let time=Date.parse(start);time<=Date.parse(end);time+=86400000){
  const date=new Date(time).toISOString().slice(0,10),day=new Date(time).getUTCDay()||7;
  const exception=resource?exceptions.find(e=>e.resource_id===resource.id&&e.date===date):null;
  const gross=resource?.active?(exception?exception.available_minutes:days.includes(day)?resource.minutes_per_day:0):0;
  const reserved=(booked.get(date)||0)+backlog,available=Math.max(0,gross-reserved);
  backlog=Math.max(0,reserved-gross);daily.push({date,grossMinutes:gross,availableMinutes:round(available)});
 }
 return{configured:Boolean(resource&&resource.active),dailyPlan:daily,availableMinutes:round(daily.reduce((s,d)=>s+d.availableMinutes,0))};
}
export function resourceCenterCapacity(db,companyId,centerName,date,defaultValue){
 const {resources,exceptions}=listResources(db,companyId),rows=resources.filter(r=>r.work_center===centerName);
 if(!rows.length)return defaultValue;
 const center=db.prepare('SELECT id,working_days FROM production_work_centers WHERE company_id=? AND name=?').get(companyId,centerName);
 const working=JSON.parse(center.working_days).includes(new Date(date+'T00:00:00Z').getUTCDay()||7);
 const total=rows.reduce((sum,r)=>sum+(!r.active?0:exceptions.find(e=>e.resource_id===r.id&&e.date===date)?.available_minutes??(working?r.minutes_per_day:0)),0);
 const centerException=db.prepare('SELECT available_minutes FROM production_capacity_exceptions WHERE company_id=? AND work_center_id=? AND date=?').get(companyId,center.id,date);
 return centerException?Math.min(total,centerException.available_minutes):total;
}

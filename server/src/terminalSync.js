import { getMobileItemInfo, applyMobileItemAction, getWarehouseState, logEmployeeAction } from './warehouse.js';
import { writeAuditEvent, writeWarehouseMovements } from './audit.js';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const types = new Set(['apply_label','login','logout','scan','search','catalog','card','add_one','remove_one','cancel']);
export function installTerminalLog(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS terminal_log (
    company_id bigint NOT NULL, user_id bigint NOT NULL, login text NOT NULL,
    packet_id text NOT NULL, kind text NOT NULL, code text NOT NULL,
    payload text NOT NULL, receipt text NOT NULL, received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(company_id,user_id,packet_id))`);
  db.exec('CREATE INDEX IF NOT EXISTS terminal_recent ON terminal_log(company_id,received_at DESC)');
}

export function syncPacket(db, product, user, packet) {
  const {id,kind,code,at,expected,parent}=packet || {};
  const stock=kind==='add_one'||kind==='remove_one';
  if (!uuid.test(id) || !types.has(kind) || !Number.isSafeInteger(at) ||
      typeof code!=='string'||code.length>1024||code.includes('\0')||
      (parent!=null&&!uuid.test(parent))||
      (stock && (!code || !Number.isSafeInteger(expected)||expected<0))) {
    return {id,status:'rejected',error:'Некорректная операция'};
  }
  const payload=JSON.stringify({kind,code,at,expected,parent});
  const {companyId,sub:userId,login:userLogin}=user;
  const actor={companyId,userId,userLogin,requestId:id};
  return db.transaction(()=>{
    // Use the same Postgres connection for the mutation, movements, audit and receipt.
    db.exec('SET LOCAL search_path TO public, warehouse_audit');
    db.prepare('SELECT pg_advisory_xact_lock(?)').get(companyId);
    const find=key=>db.prepare('SELECT payload,receipt,code FROM terminal_log WHERE company_id=? AND user_id=? AND packet_id=?').get(companyId,userId,key);
    const previous=find(id);
    if(previous) return previous.payload===payload ? JSON.parse(previous.receipt) :
      {id,status:'rejected',error:'Идентификатор уже использован'};
    function save(receipt) {
      const ack={id,...receipt};
      db.prepare('INSERT INTO terminal_log(company_id,user_id,login,packet_id,kind,code,payload,receipt) VALUES (?,?,?,?,?,?,?,?)')
        .run(companyId,userId,userLogin,id,kind,code,payload,JSON.stringify(ack));
      return ack;
    }
    if(kind==='apply_label'){
      if(!user.permissions.includes('edit_warehouse')) return save({status:'conflict',error:'Нет прав на маркировку'});
      const label=db.prepare(`UPDATE virtual_labels SET applied_at=clock_timestamp(),applied_by=?
        WHERE company_id=? AND code=? AND applied_at IS NULL RETURNING label_id,name,kind`).get(userLogin,companyId,code);
      if(!label) return save({status:'conflict',error:'Этикетка уже наклеена или отсутствует на складе'});
      writeAuditEvent(db,{...actor,source:'warehouse_mobile',actionType:'apply_label',entityType:'virtual_label',
        entityId:label.label_id,entityName:label.name,details:{deviceTime:at,kind:label.kind}});
      return save({status:'ok',labelId:label.label_id});
    }
    if(!stock) return save({status:'ok'});
    const reject=error=>save({status:'conflict',error});
    if(!user.permissions.includes('edit_warehouse')) return reject('Нет прав на изменение');
    if(parent){
      const prior=find(parent);
      if(!prior || prior.code!==code || JSON.parse(prior.receipt).status!=='ok')
        return reject('Предыдущая операция не проведена');
    }
    db.prepare('SELECT id FROM items WHERE company_id=? AND id=? FOR UPDATE').get(companyId,code);
    const found=getMobileItemInfo(db,companyId,code);
    if(found?.objectType!=='item'||found.item.id!==code) return reject('Товар не найден');
    if(found.item.quantity!==expected || (kind==='remove_one' && expected<1))
      return reject('Остаток изменился. На складе '+found.item.quantity);
    const before=getWarehouseState(db,companyId);
    let data;
    try { data=applyMobileItemAction(db,companyId,code,kind,userLogin); }
    catch(e) { if(e.code==='PRODUCTION_STOCK_CONFLICT') return reject(e.message); throw e; }
    const after=getWarehouseState(db,companyId);
    product.recordSnapshot(user,before,after,'manual','mobile');
    writeWarehouseMovements(db,before,after,actor);
    logEmployeeAction(db,{...actor,actionType:'mobile_'+kind,targetType:'item',targetId:code,
      targetName:found.item.name,details:payload});
    writeAuditEvent(db,{...actor,source:'warehouse_mobile',actionType:kind,entityType:'item',
      entityId:code,entityName:found.item.name,quantityDelta:kind==='add_one'?1:-1,
      before:found.item,after:data.item,details:{deviceTime:at}});
    return save({status:'ok',quantity:data.item?.quantity??0,deleted:!data.item});
  })();
}

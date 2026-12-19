import { randomUUID, randomBytes } from 'node:crypto';
import { parseSpecs, labelDetails } from '../../shared/virtualLabel.mjs';

export const specColumns = `units_per_box AS "unitsPerBox", weight_kg AS "weightKg",
  width_mm AS "widthMm", depth_mm AS "depthMm", height_mm AS "heightMm"`;

const valid = (s,n) => typeof s==='string' && s.trim() && s.trim().length<=n && !/[\x00-\x1f\x7f]/.test(s);
export function issueLabels(db,user,{kind,rows}={}) {
  if (!['box','item'].includes(kind) || !Array.isArray(rows) || !rows.length || rows.length>1000 ||
      rows.some(r=>!valid(r?.id,48)||!valid(r?.name,120))) {
    throw Object.assign(new Error('Нужно от 1 до 1000 строк. ID до 48 символов, название до 120.'),{status:400});
  }
  const batch=randomUUID();
  const labels = rows.map((row, seq) => {
    let specs;
    try {
      specs = parseSpecs(kind, row);
    } catch (e) {
      throw Object.assign(new Error('Строка ' + (seq + 1) + '. ' + e.message), {status: 400});
    }
    return {seq, label_id: row.id.trim(), name: row.name.trim(), ...specs,
      code: 'OFV-' + randomBytes(16).toString('hex').toUpperCase()};
  });
  db.prepare(`INSERT INTO virtual_labels(company_id,batch,kind,created_by,seq,label_id,name,code,
      units_per_box,weight_kg,width_mm,depth_mm,height_mm)
    SELECT ?,?::uuid,?,?,seq,label_id,name,code,"unitsPerBox","weightKg","widthMm","depthMm","heightMm"
    FROM jsonb_to_recordset(?::jsonb) AS entries(seq int,label_id text,name text,code text,
      "unitsPerBox" int,"weightKg" numeric,"widthMm" numeric,"depthMm" numeric,"heightMm" numeric)`)
    .run(user.companyId,batch,kind,user.login,JSON.stringify(labels));
  return {batch};
}

export function installVirtualLabels(app,db,auth,permission) {
  const path='/api/warehouse/virtual-labels';
  function route(handler) {
    return (req,res)=>{
      if(!req.user.companyId) return res.sendStatus(403);
      res.set('Cache-Control','no-store');
      try { res.json(handler(req.user,req)); }
      catch(e){
        if(e.code==='23505') return res.status(409).json({error:'ID повторяется в списке или уже выпущен. Партия не создана.'});
        if(e.status===400) return res.status(400).json({error:e.message});
        console.error('virtual labels',e.code);
        res.status(500).json({error:'Ошибка обработки этикеток'});
      }
    };
  }
  app.post(path,auth,permission('edit_warehouse'),route((user,req)=>issueLabels(db,user,req.body??{})));
  app.get(path,auth,permission('view_warehouse'),route(user=>db.prepare(`
    SELECT batch,kind,min(created_at) AS created_at,min(created_by) AS created_by,
    max(label_id) FILTER (WHERE seq=0) AS first_id,max(name) FILTER (WHERE seq=0) AS name,
    count(*) AS total,count(applied_at) AS done FROM virtual_labels WHERE company_id=?
    GROUP BY batch,kind ORDER BY min(created_at) DESC`).all(user.companyId)));
  app.get(path+'/batch/:batch',auth,permission('view_warehouse'),route((user,req)=>db.prepare(`
    SELECT label_id AS id,name,code,applied_at,applied_by,${specColumns} FROM virtual_labels
    WHERE company_id=? AND batch::text=? ORDER BY seq`).all(user.companyId,req.params.batch)));
  app.get(path+'/scan/:code',auth,permission('view_warehouse'),route((user,req)=>{
    const item=db.prepare(`SELECT code AS id,label_id,name,kind,applied_by,applied_at,${specColumns} FROM virtual_labels
      WHERE company_id=? AND code=?`).get(user.companyId,req.params.code);
    if(!item) throw Object.assign(new Error('Этикетка не найдена на этом складе'),{status:400});
    return {type:'virtual',item:{...item,details:labelDetails(item).join('\n')}};
  }));
}

const {addr,config,priv}=require('./lab.cjs');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const cfg=config();
async function request(route, token, body, expected=200) {
  const headers={};
  if(token) headers.Authorization='Bearer '+token;
  if(body!==undefined) headers['Content-Type']='application/json';
  const response=await fetch(addr+'/api/'+route,{headers,method:body===undefined?'GET':'POST',
      body:body===undefined?undefined:typeof body==='string'?body:JSON.stringify(body),
      redirect:'error',signal:AbortSignal.timeout(8000)});
  const data=await response.json().catch(()=>({}));
  assert.equal(response.status,expected,route+' expected '+expected+', received '+response.status+' '+(data.code||data.error||''));
  return data;
}
const login=(login,password)=>request('auth/login',null,{login,password});
async function setup() {
  const {token}=await login('admin',cfg.admin);
  const {companies}=await request('companies',token);
  for(const [name,username,password] of [['Стенд UWB','uwb',cfg.ui],['UWB — только симуляция','uwb-test',cfg.test]]) {
    let c=companies.find(c=>c.name===name);
    if(!c) c=(await request('companies',token,{name,directorLogin:username,directorPassword:password})).company;
    if(username==='uwb' && !c.employees?.some(e=>e.login==='uwb-usb')) {
      await request('users',token,{companyId:c.id,login:'uwb-usb',password:cfg.device,permissions:['view_warehouse'],role:'employee'});
    }
    const a=await login(username,password);
    assert.equal(a.user.companyId,c.id);
    assert.equal((await request('auth/me',a.token)).user.login,username);
    await request('warehouse/state',a.token);
    console.log('Verified warehouse and login:',name,c.id,username);
  }
  const access=path.join(priv,'access.txt');
  if (!fs.existsSync(access)) fs.writeFileSync(access,[
   'Open Factory · доступ только на этом ПК',addr+'/login','',
   'Стенд UWB для реального тэга','Логин    uwb','Пароль   '+cfg.ui,'',
   'Отдельный склад с искусственными данными','Логин    uwb-test','Пароль   '+cfg.test,'',
   'Пароли относятся только к локальному стенду. Не выгружайте этот файл в Git.',
   'Учётная запись uwb-usb зарезервирована для подключения тэга.'].join('\r\n'),{flag:'wx',mode:0o600});
}
module.exports={request,login,cfg};
if(require.main===module) setup().catch(e=>{console.error(e.message);process.exitCode=1;});

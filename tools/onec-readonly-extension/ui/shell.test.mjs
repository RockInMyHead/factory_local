import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
test('HTML composer dispatches only explicit actions and preserves a draft during streamed updates',()=>{
 const html=readFileSync(new URL('./shell.html',import.meta.url),'utf8');
 const ids=[...html.matchAll(/id="([^"]+)"/g)].map(x=>x[1]);
 const nodes=Object.fromEntries(ids.map(id=>[id,{value:'',className:'panel',scrollHeight:500,scrollTop:450,clientHeight:100}]));
 const window={}; vm.runInNewContext(html.match(/<script nonce="__NONCE__">([\s\S]*?)<\/script>/)[1],{window,document:{getElementById:id=>nodes[id]}});
 nodes.message.value='Привет';nodes.send.onclick();assert.equal(JSON.parse(nodes['of-mailbox'].value).payload.text,'Привет');
 nodes['of-mailbox'].value='';nodes.message.value='Черновик';window.ofUpdate('<p>Ответ</p>','Пишет',true,'');assert.equal(nodes.message.value,'Черновик');assert.equal(nodes.send.disabled,true);assert.equal(nodes.stop.hidden,false);
 nodes.stop.onclick();assert.equal(JSON.parse(nodes['of-mailbox'].value).action,'stop');
 nodes['of-mailbox'].value='';nodes.chatKey.value='test-secret';nodes.apply.onclick();assert.equal(nodes.chatKey.value,'');assert.equal(JSON.parse(nodes['of-mailbox'].value).action,'settings');
 assert.ok(!html.includes('fetch('));
});

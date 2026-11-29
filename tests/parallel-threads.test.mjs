import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { ThreadEvents, eventThread } from '../thread-events.js';

// Exercise the real bridge dispatchers without a live Codex account.
const server = stripTypeScriptTypes(readFileSync(new URL('../server.ts', import.meta.url), 'utf8'));
const ui = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
function definition(source, name) {
  const match = source.match(new RegExp('^(?:async )?function '+name+'\\([^]*?(?=^(?:async )?function |^const |^let |^class )','m'));
  assert.ok(match, name);
  return match[0];
}

test('interleaved turns and pending approvals stay in their subscribed chats', async () => {
  const sent = [], wsInbox = [], sseInbox = [];
  const ws = { readyState:1, send:text => wsInbox.push(JSON.parse(text)) };
  const sse = { write:text => sseInbox.push(JSON.parse(text.slice(6))) };
  const threadEvents = new ThreadEvents();
  const ctx = vm.createContext({ clients:[ws], sseClients:[sse], WebSocket:{OPEN:1},
    threadEvents, eventThread, sendRaw:msg => sent.push(msg), notifyNtfyTurnCompleted() {} });
  for (const name of ['broadcast','handleClient','dispatchBrowserMessage','handleCodex'])
    vm.runInContext(definition(server,name),ctx);
  await ctx.handleClient(ws,{type:'thread/subscribe',threadId:'a'});
  threadEvents.subscriptions.set(sse,'b');
  const emit = (method,threadId,params={}) => ctx.handleCodex({method,params:{threadId,...params}});
  for (const id of ['a','b','a','b']) emit('item/agentMessage/delta',id,{delta:id});
  emit('turn/completed','b',{turn:{id:'bt'}});
  emit('item/started',undefined);
  for (const [inbox,id,count] of [[wsInbox,'a',2],[sseInbox,'b',3]]) {
    const events=inbox.filter(msg => msg.type==='codex/notification');
    assert.equal(events.length,count);
    assert.ok(events.every(msg => msg.payload.params.threadId===id));
  }
  const ask = {id:7,method:'item/commandExecution/requestApproval',params:{threadId:'b',turnId:'next'}};
  ctx.handleCodex(ask);
  assert.equal(sseInbox.at(-1).requests[0].id,7);
  assert.equal(wsInbox.at(-1).type,'codex/notification');
  const answer = {type:'codex/response',requestId:7,result:{decision:'accept'}};
  await assert.rejects(ctx.dispatchBrowserMessage({...answer,threadId:'a'}));
  await ctx.handleClient(ws,{type:'thread/subscribe',threadId:'b'});
  assert.equal(wsInbox.at(-1).requests[0].id,7);
  await ctx.dispatchBrowserMessage({...answer,threadId:'b'});
  await assert.rejects(ctx.dispatchBrowserMessage({...answer,threadId:'b'}));
  assert.equal(sent.length,1);
  assert.deepEqual(wsInbox.at(-1).requests,[]);
  assert.deepEqual(sseInbox.at(-1).requests,[]);
});

test('a late event after navigation cannot render in the new conversation', () => {
  const rendered=[];
  const ctx=vm.createContext({state:{active:{id:'b'}},upsertItem:item=>rendered.push(item.id)});
  vm.runInContext(definition(ui,'onNotification'),ctx);
  for(const threadId of ['a',undefined,'b']){
    ctx.onNotification('item/completed',{threadId,turnId:'turn',item:{id:'item-'+threadId}});
  }
  ctx.onNotification('turn/completed',{threadId:'a',turn:{items:[{id:'old'}]}});
  assert.deepEqual(rendered,['item-b']);
});

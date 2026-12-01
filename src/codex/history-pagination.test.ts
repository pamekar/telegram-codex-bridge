import test from 'node:test';
import assert from 'node:assert/strict';
import {CodexAppServerClient} from './app-server.js';
import {extractTurnArtifactsFromHistory} from '../service/turn-artifacts.js';
const logger={info:async()=>{},warn:async()=>{},error:async()=>{}};
function client(handler: (method: string, params: any, options?: any) => Promise<any>) { const c=new CodexAppServerClient('unused','/tmp/unused',logger);(c as any).request=handler;return c; }
test('metadata-only resume never reads history',async()=>{
 const methods: string[]=[];const c=client(async(method,params)=>{methods.push(method);assert.equal(params.excludeTurns,true);return {thread:{id:'t',turns:[]}};});
 await c.resumeThread('t',{excludeTurns:true});assert.deepEqual(methods,['thread/resume']);
});
test('final recovery pages only the requested turn and preserves item order',async()=>{
 const requests: Array<{method:string;params:any}>=[];const c=client(async(method,params,options)=>{
  requests.push({method,params});
  if(method==='thread/resume') {assert.equal(params.excludeTurns,true);return {thread:{id:'t',turns:[]}};}
  assert.equal(options.terminateOnTimeout,false);
  if(method==='thread/turns/list') {assert.equal(params.itemsView,'notLoaded');return {data:[{id:'target',status:'completed'},{id:'unrelated',status:'completed'}],nextCursor:'older'};}
  assert.equal(params.turnId,'target');
  if(!params.cursor)return {data:[{turnId:'target',item:{id:'c',type:'agentMessage',phase:'commentary',text:'Working'}}],nextCursor:'items-2'};
  return {data:[{turnId:'target',item:{id:'f',type:'agentMessage',phase:'final_answer',text:'Recovered final'}}],nextCursor:null};
 });
 const recovered=await extractTurnArtifactsFromHistory(c,'t','target');assert.equal(recovered.finalMessage,'Recovered final');assert.equal(recovered.requestedTurnFound,true);assert.equal(requests.filter(x=>x.method==='thread/turns/list').length,1);assert.equal(requests.filter(x=>x.method==='thread/items/list').length,2);
});
test('default history remains chronological across turn pages',async()=>{
 const c=client(async(method,params,options)=>{
  if(method==='thread/resume')return {thread:{id:'t',turns:[]}};
  assert.equal(options.terminateOnTimeout,false);
  if(method==='thread/turns/list')return params.cursor?{data:[{id:'old',status:'completed'}],nextCursor:null}:{data:[{id:'new',status:'completed'}],nextCursor:'older'};
  return {data:[{turnId:params.turnId,item:{type:'agentMessage',phase:'final_answer',text:params.turnId}}],nextCursor:null};
 });
 const r=await c.resumeThread('t');assert.deepEqual(r.thread.turns.map(x=>x.id),['old','new']);assert.deepEqual(r.thread.turns.map(x=>x.items[0]?.text),['old','new']);
});
test('repeated history cursors fail without stopping the runtime',async()=>{
 const c=client(async(method,params,options)=>{
  if(method==='thread/resume')return {thread:{id:'t',turns:[]}};
  assert.equal(options.terminateOnTimeout,false);return {data:[],nextCursor:'same'};
 });
 await assert.rejects(c.resumeThread('t'),/Repeated turn history cursor/);
});

test('legacy Codex falls back to full turn pages without stopping runtime', async () => {
 const calls: string[]=[];
 const c=client(async(method,params,options)=>{
  calls.push(method);
  if(method==='thread/resume') return {thread:{id:'t',turns:[]}};
  assert.equal(options.terminateOnTimeout,false);
  if(method==='thread/items/list') throw new Error('thread/items/list is not supported yet');
  return {data:params.itemsView==='full'?[{id:'target',items:[{type:'agentMessage',phase:'final_answer',text:'Legacy final'}]}]:[{id:'target'}],nextCursor:null};
 });
 assert.equal((await c.resumeThread('t')).thread.turns[0]?.items[0]?.text,'Legacy final');
 assert.ok(calls.includes('thread/items/list'));
});

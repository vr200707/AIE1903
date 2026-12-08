import assert from "node:assert/strict";
import test from "node:test";
import {mkdir,mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import path from "node:path";
import {pathToFileURL} from "node:url";
import React,{act} from "react";
import {createRoot} from "react-dom/client";
import {JSDOM} from "jsdom";
import ts from "typescript";
import {afterSignIn,fromInput} from "../lib/coordination.ts";

const frontend=path.resolve(import.meta.dirname,"..");
const cache=path.join(frontend,".cache");
await mkdir(cache,{recursive:true});
const temp=await mkdtemp(path.join(cache,"coordination-test-"));
test.after(()=>rm(temp,{recursive:true,force:true}));
async function loadComponent(file){
  let source=await readFile(path.join(frontend,"components","coordination",file),"utf8");
  for(const lib of ["coordination","portal"])
    source=source.replaceAll(`@/lib/${lib}`,pathToFileURL(path.join(frontend,"lib",lib+".ts")).href);
  source=source.replace('import {useRouter} from "next/navigation";','const testRouter={push:url=>window.history.pushState(null,"",url)};const useRouter=()=>testRouter;')
    .replace('"./usePortalData"','"./usePortalData.mjs"')
    .replace('import Link from "next/link";','function Link({href,children}){return <a href={href}>{children}</a>;}');
  const output=path.join(temp,path.parse(file).name+".mjs");
  await writeFile(output,ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,
    target:ts.ScriptTarget.ES2022}}).outputText);
  return import(pathToFileURL(output).href);
}
await loadComponent("usePortalData.ts");
const {default:RoundDesk}=await loadComponent("RoundDesk.tsx");
const {default:ResponseForm}=await loadComponent("ResponseForm.tsx");
const start=fromInput("2099-04-01T09:00");
const request={id:"a".repeat(32),candidate_name:"Alice",reviewer_name:"Bo",reviewer:"r",status:"proposed",
  options:[],recommended:null,attempt:0,retries:3,window_start:start,window_end:start+5400,slots:[]};
function mount(t){
  const dom=new JSDOM('<div id="root"></div>',{url:"http://localhost"});
  globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  const root=createRoot(document.querySelector("#root"));
  t.after(async()=>{await act(()=>root.unmount());dom.window.close();});
  return async(component,props)=>act(()=>root.render(React.createElement(component,props)));
}
const button=text=>[...document.querySelectorAll("button")].find(b=>b.textContent===text);

test("participant submits selected UTC+8 slots; declining never submits availability",async t=>{
  const render=mount(t),answers=[];
  await render(ResponseForm,{request,busy:false,submit:(...args)=>answers.push(args)});
  assert.equal(button("Submit response").disabled,true);
  const slots=document.querySelectorAll('input[type="checkbox"]');
  assert.equal(slots.length,3);
  await act(()=>slots[0].click());
  await act(()=>slots[1].click());
  await act(()=>button("Submit response").click());
  assert.deepEqual(answers.shift(),["accept",[start,start+1800]]);
  await act(()=>document.querySelectorAll('input[type="radio"]')[1].click());
  await act(()=>button("Submit response").click());
  assert.deepEqual(answers.shift(),["decline",[]]);
});

test("manager selects a pool and confirms a common time without intermediate approvals",async t=>{
  const render=mount(t),calls=[];
  const round={id:"round",name:"Research seminar",window_start:start,window_end:start+86400,minutes:60,generation:"ready"};
  const data={
    "/manager/rounds":[], "/manager/requests":[],
    "/manager/candidates":[{id:"c",name:"Alice",packages:[{id:"p",filename:"CV.pdf"}]}],
    "/manager/reviewers":[{id:"r",name:"Bo",keywords:["robotics"]}],
    "/manager/email":{from_email:"manager@example.test",configured:true,frontend_url:"https://example.test"}
  };
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    const route=url.slice("/api/portal".length);
    if(options.method==="GET"){
      assert.ok(route in data);return {ok:true,json:async()=>data[route]};
    }
    calls.push([route,JSON.parse(options.body)]);
    if(route==="/manager/auto-rounds"){
      data["/manager/rounds"]=[round];
      data["/manager/requests"]=[{...request,round_id:round.id,package:"p",reason:"Shared research: robotics",
        candidate_response:"accept",reviewer_response:"accept",status:"responses_collected",options:[start,start+1800],recommended:start}];
    }
    if(route.endsWith("/schedule")&&calls.length>2)data["/manager/rounds"]=[{...round,finished:true}];
    return {ok:true,json:async()=>({id:round.id})};
  });
  await render(RoundDesk,{});
  assert.equal(button("Start round").disabled,true);
  for(const input of document.querySelectorAll('input[type="checkbox"]'))await act(()=>input.click());
  await act(()=>button("Start round").click());
  assert.equal(calls[0][0],"/manager/auto-rounds");
  assert.deepEqual(calls[0][1].candidates,["c"]);assert.deepEqual(calls[0][1].reviewers,["r"]);
  assert.ok(calls[0][1].nonce.length>=8);
  assert.deepEqual([...document.querySelectorAll("tbody td")].slice(2,4).map(td=>td.textContent),["accept","accept"]);
  assert.ok(document.querySelector('a[href="/manager/email"]'));
  assert.equal(button("Approve match"),undefined);
  assert.equal(button("Approve sending invitations"),undefined);
  const select=document.querySelector('select[aria-label="Final time for Alice"]');
  await act(()=>{select.value=String(start+1800);select.dispatchEvent(new window.Event("change",{bubbles:true}));});
  await act(()=>button("Confirm").click());
  assert.deepEqual(calls.slice(1),[[`/manager/requests/${request.id}/schedule`,{start:start+1800}]]);
  assert.equal(window.location.pathname,"/");
  await act(()=>button("End coordination").click());
  assert.ok(document.querySelector('[role="alertdialog"]'));
  await act(()=>button("Keep coordinating").click());
  assert.equal(document.querySelector('[role="alertdialog"]'),null);
  await act(()=>button("Confirm").click());
  assert.equal(window.location.pathname+window.location.search,"/manager/results?round=round");
});

test("email deep links survive login only for appropriate local portal destinations",()=>{
  const url="/requests/"+request.id;
  assert.equal(afterSignIn("candidate",url),url);
  assert.equal(afterSignIn("reviewer",url),url);
  assert.equal(afterSignIn("manager",url),"/manager");
  assert.equal(afterSignIn("candidate","//outside.example"),"/recruitment");
});

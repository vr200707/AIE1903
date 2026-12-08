"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { portal } from "@/lib/portal";

export function usePortalData<T>(path:string, poll=0) {
  const [result,setResult]=useState<{path:string;data?:T;error:string}>();
  const active=useRef<AbortController|null>(null);
  const refresh=useCallback(()=>{
    active.current?.abort();
    const request=new AbortController();
    active.current=request;
    return portal<T>(path,"GET",undefined,request.signal).then(data=>{
      if(!request.signal.aborted)setResult({path,data,error:""});
    },error=>{
      if(!request.signal.aborted)setResult(prev=>({path,data:prev?.path===path?prev.data:undefined,
        error:error instanceof Error?error.message:"Loading failed."}));
    });
  },[path]);
  useEffect(()=>{
    void refresh();
    const timer=poll?window.setInterval(refresh,poll):undefined;
    return ()=>{active.current?.abort();clearInterval(timer);};
  },[refresh,poll]);
  return {data:result?.path===path?result.data:undefined,refresh,error:result?.path===path?result.error:""};
}

export function useAction(refresh:()=>Promise<void>) {
  const [busy,setBusy]=useState(false), [message,setMessage]=useState("");
  async function act(fn:()=>Promise<unknown>,success="Saved.") {
    setBusy(true);setMessage("");
    try {await fn();await refresh();setMessage(success);}
    catch(e){setMessage(e instanceof Error?e.message:"Action failed.");}
    finally{setBusy(false);}
  }
  return {busy,message,act};
}

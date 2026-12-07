"use client";

import {useCallback,useEffect,useRef,useState,type ReactNode,type RefObject} from "react";
import {overviewPose,résuméPose,type CameraPose,type PointerPose} from "./camera";
import type {ResumeSection} from "./models";
import ResumeSectionPanel from "./ResumeSectionPanel";

export default function AvatarGallery({sections,candidateId,sourcePDF,renderModel}:{
  sections:ResumeSection[];candidateId:string;sourcePDF:string;renderModel:(pose:CameraPose,pointer:RefObject<PointerPose>)=>ReactNode;
}) {
  const [index,setIndex]=useState(0);
  const [detail,setDetail]=useState(true);
  const [fullscreen,setFullscreen]=useState<"native"|"expanded"|null>(null);
  const pointer=useRef<PointerPose>({yaw:0,pitch:0});
  const stage=useRef<HTMLElement>(null);
  const wheelTime=useRef(-Infinity);
  const wheelTravel=useRef(0);
  const startTouch=useRef<number|null>(null);
  const step=useCallback((direction:number)=>{
    setDetail(true);
    setIndex(i=>(i+direction+sections.length)%sections.length);
  },[sections.length]);
  useEffect(()=>{
    const node=stage.current!;
    function scroll(event:WheelEvent){
      if((event.target instanceof Element && event.target.closest("[data-resume-panel]"))||event.ctrlKey||Math.abs(event.deltaX)>Math.abs(event.deltaY)||event.deltaY===0)return;
      event.preventDefault();
      const now=performance.now();
      if(now-wheelTime.current<480)return;
      const delta=event.deltaMode===0?event.deltaY:event.deltaY*20;
      if(Math.sign(wheelTravel.current)!==Math.sign(delta))wheelTravel.current=0;
      wheelTravel.current+=delta;
      if(Math.abs(wheelTravel.current)<28)return;
      step(Math.sign(wheelTravel.current));
      wheelTravel.current=0;
      wheelTime.current=now;
    }
    node.addEventListener("wheel",scroll,{passive:false});
    return ()=>node.removeEventListener("wheel",scroll);
  },[step]);
  useEffect(()=>{
    const sync=()=>{
      if(document.fullscreenElement===stage.current)setFullscreen("native");
      else setFullscreen(mode=>mode==="native"?null:mode);
    };
    document.addEventListener("fullscreenchange",sync);
    return ()=>document.removeEventListener("fullscreenchange",sync);
  },[]);
  useEffect(()=>{
    if(fullscreen!=="expanded")return;
    const previousOverflow=document.body.style.overflow;
    document.body.style.overflow="hidden";
    const escape=(event:KeyboardEvent)=>{
      if(event.key==="Escape")setFullscreen(null);
    };
    document.addEventListener("keydown",escape);
    return ()=>{
      document.body.style.overflow=previousOverflow;
      document.removeEventListener("keydown",escape);
    };
  },[fullscreen]);

  async function toggleFullscreen(){
    const node=stage.current;
    if(!node)return;
    if(fullscreen==="expanded"){
      setFullscreen(null);
    }else if(document.fullscreenElement===node){
      await document.exitFullscreen();
    }else{
      try{
        if(!node.requestFullscreen)throw new Error("Fullscreen API is unavailable.");
        await node.requestFullscreen();
      }catch{
        setFullscreen("expanded");
      }
    }
  }

  const entry=sections[index];
  const toggle=()=>setDetail(value=>!value);
  const pose=detail?résuméPose(candidateId,index):overviewPose;
  return <section ref={stage} aria-label="Career avatar"
    className={`isolate min-w-0 bg-[#32271f] text-[#f7efdd] ${fullscreen
      ?`${fullscreen==="expanded"?"fixed inset-0 z-[100]":"relative"} h-dvh w-full overflow-x-hidden overflow-y-auto lg:overflow-hidden`
      :"relative overflow-hidden rounded-[22px] shadow-[0_24px_45px_-32px_#422a1e]"}`}
    onKeyDown={event=>{
      if(event.target instanceof Element && event.target.closest("[data-resume-panel]"))return;
      if(event.key==="ArrowDown"||event.key==="ArrowUp"){
        event.preventDefault();step(event.key==="ArrowDown"?1:-1);
      }
    }}
    onTouchStart={event=>{
      startTouch.current=event.target instanceof Element && event.target.closest("[data-resume-panel]")
        ? null : event.touches[0].clientY;
    }}
    onTouchEnd={event=>{
      if(startTouch.current===null)return;
      const distance=startTouch.current-event.changedTouches[0].clientY;
      startTouch.current=null;
      if(Math.abs(distance)>45)step(Math.sign(distance));
    }}>
    <button type="button" onClick={()=>void toggleFullscreen()} aria-pressed={!!fullscreen}
      aria-label={fullscreen?"Exit fullscreen":"Enter fullscreen"} title={fullscreen?"Exit fullscreen (Esc)":"Enter fullscreen"}
      className="absolute right-4 top-4 z-30 grid h-11 w-11 place-items-center rounded-full border border-[#efd8ae]/50 bg-[#2e221b]/75 text-[#fff2d8] transition hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-[#f4d596]">
      <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        {fullscreen?<path d="M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5"/>:
          <path d="M9 4H4v5m11-5h5v5M9 20H4v-5m11 5h5v-5"/>}
      </svg>
    </button>
    <div className={`relative bg-[radial-gradient(ellipse_at_28%_32%,#89694e_0%,#503a2d_50%,#2c241c_90%)] ${fullscreen
      ?detail?"h-[51dvh] min-h-[230px] lg:h-full":"h-full"
      :"h-[min(64vh,720px)] min-h-[350px] lg:h-[clamp(520px,66vh,760px)]"} ${detail?"":"lg:bg-[radial-gradient(ellipse_at_50%_38%,#89694e_0%,#503a2d_50%,#2c241c_90%)]"}`}>
      {renderModel(pose,pointer)}
      <button type="button" onClick={toggle} aria-pressed={!detail}
        onPointerMove={event=>{
          if(event.pointerType==="touch")return;
          const rect=event.currentTarget.getBoundingClientRect();
          pointer.current={yaw:(.5-(event.clientX-rect.left)/rect.width)*.36,pitch:(.5-(event.clientY-rect.top)/rect.height)*.12};
        }}
        onPointerLeave={()=>{pointer.current={yaw:0,pitch:0};}}
        aria-label={detail?"Show avatar overview":"Show résumé details"}
        className="absolute inset-0 z-10 cursor-zoom-out focus-visible:outline-2 focus-visible:outline-offset-[-5px] focus-visible:outline-[#f4d596] aria-pressed:cursor-zoom-in"/>
    </div>
    {detail && <>
      <div className="pointer-events-none absolute inset-y-0 right-0 hidden w-[56%] bg-gradient-to-r from-transparent via-[#2e221c]/55 to-[#29211a] lg:block" aria-hidden="true"/>
      <ResumeSectionPanel key={index} section={entry} sourcePDF={sourcePDF}/>
      {sections.length>1 && <nav aria-label="Résumé sections" className="relative z-20 flex items-center justify-end gap-3 px-5 pb-4 text-xs text-[#efdbbb] lg:absolute lg:bottom-0 lg:right-0">
        <button type="button" onClick={()=>step(-1)} aria-label="Previous section" className="grid h-9 w-9 place-items-center rounded-full border border-[#efd8ae]/40 hover:bg-white/10">↑</button>
        <span className="min-w-9 text-center tabular-nums">{index+1} / {sections.length}</span>
        <button type="button" onClick={()=>step(1)} aria-label="Next section" className="grid h-9 w-9 place-items-center rounded-full border border-[#efd8ae]/40 hover:bg-white/10">↓</button>
      </nav>}
    </>}
  </section>;
}

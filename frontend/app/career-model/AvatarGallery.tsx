"use client";

import {useCallback,useEffect,useRef,useState,type ReactNode,type RefObject} from "react";
import {overviewPose,résuméPose,type CameraPose,type PointerPose} from "./camera";
import type {ResumeSection} from "./models";
import ResumeSectionPanel from "./ResumeSectionPanel";
import PersonalProfilePanel, {type PersonalProfile} from "./PersonalProfilePanel";

export default function AvatarGallery({sections,candidateId,sourcePDF,personalProfile,renderModel}:{
  sections:ResumeSection[];candidateId:string;sourcePDF:string;renderModel:(pose:CameraPose,pointer:RefObject<PointerPose>)=>ReactNode;
  personalProfile?: PersonalProfile | null;
}) {
  const [index,setIndex]=useState(0);
  const [detail,setDetail]=useState(true);
  const pointer=useRef<PointerPose>({yaw:0,pitch:0});
  const stage=useRef<HTMLElement>(null);
  const wheelTime=useRef(-Infinity);
  const wheelTravel=useRef(0);
  const startTouch=useRef<number|null>(null);
  const sectionCount=sections.length+(personalProfile?1:0);
  const step=useCallback((direction:number)=>{
    setDetail(true);
    setIndex(i=>(i+direction+sectionCount)%sectionCount);
  },[sectionCount]);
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
    if(sectionCount<2)return;

    function turnPage(event:KeyboardEvent){
      if(event.defaultPrevented||event.isComposing||event.altKey||event.ctrlKey||event.metaKey)return;

      const target=event.target instanceof Element ? event.target : null;
      if(target?.closest("input, textarea, select, [contenteditable], [role='textbox']"))return;

      const space=event.key===" ";
      if(space&&target?.closest("button, summary, [role='button']"))return;

      const next=space||event.key==="ArrowDown"||event.key==="ArrowRight";
      const previous=event.key==="ArrowUp"||event.key==="ArrowLeft";
      if(!next&&!previous)return;

      event.preventDefault();
      if(!event.repeat)step(next?1:-1);
    }

    window.addEventListener("keydown",turnPage);
    return ()=>window.removeEventListener("keydown",turnPage);
  },[sectionCount,step]);
  const showingPersonal=!!personalProfile&&index===0;
  const entry=sections[index-(personalProfile?1:0)];
  const toggle=()=>setDetail(value=>!value);
  const pose=detail?résuméPose(candidateId,index):overviewPose;
  return <section ref={stage} aria-label="Career avatar"
    aria-keyshortcuts={sectionCount>1?"Space ArrowDown ArrowRight ArrowUp ArrowLeft":undefined}
    className="relative isolate min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto lg:overflow-hidden"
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
    <div className={`relative bg-[radial-gradient(ellipse_at_28%_32%,#89694e_0%,#503a2d_50%,#2c241c_90%)] ${detail
      ?"h-[51dvh] min-h-[230px] lg:h-full"
      :"h-full lg:bg-[radial-gradient(ellipse_at_50%_38%,#89694e_0%,#503a2d_50%,#2c241c_90%)]"}`}>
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
      {showingPersonal && personalProfile ? <PersonalProfilePanel profile={personalProfile}/>
        : <ResumeSectionPanel key={index} section={entry} sourcePDF={sourcePDF}/>}
      {sectionCount>1 && <nav aria-label="Résumé sections" className="relative z-20 flex items-center justify-end gap-3 px-5 pb-4 text-xs text-[#efdbbb] lg:absolute lg:bottom-0 lg:right-0">
        <button type="button" onClick={()=>step(-1)} aria-label="Previous section" className="grid h-9 w-9 place-items-center rounded-full border border-[#efd8ae]/40 hover:bg-white/10">↑</button>
        <span className="min-w-9 text-center tabular-nums">{index+1} / {sectionCount}</span>
        <button type="button" onClick={()=>step(1)} aria-label="Next section" className="grid h-9 w-9 place-items-center rounded-full border border-[#efd8ae]/40 hover:bg-white/10">↓</button>
      </nav>}
    </>}
  </section>;
}

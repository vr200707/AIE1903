"use client";

import {useEffect, useRef, useState, type ReactNode} from "react";
import Reader from "./Reader";
import {ArrowLeft, ArrowRight, MountainSnow} from "lucide-react";

// Painter's algorithm. Each snow ridge is a strip of triangles in world space.
// Nearer vertices shift farther when the viewer moves across the scene.
function terrain(ctx:CanvasRenderingContext2D, w:number,h:number,eye:number) {
  let seed=712;
  function rnd(){seed=seed*16807%2147483647;return seed/2147483647}
  ctx.clearRect(0,0,w,h);
  type Point=[number,number];
  function face(color:string,...pts:Point[]){
    ctx.beginPath(); for(const [x,y] of pts)ctx.lineTo(x,y);
    ctx.closePath();ctx.fillStyle=ctx.strokeStyle=color;ctx.lineWidth=.8;ctx.stroke();ctx.fill()
  }
  const palettes=[
    ["#fffaf0","#ffeadc","#c4d9ec","#a5c6df","#86b2d1"],
    ["#fffdf6","#fff1e6","#acd1e6","#76a9ca","#5085ae"],
    ["#edfaff","#c6e6f5","#85b3d2","#5289b1","#365f8c"]
  ];
  palettes.forEach(([sun,light,ice,shade,rock],layer)=>{
    const scale=Math.max(420,w);
    const bottom=h*(.88+layer*.16);
    const peaks=layer===0?[-.05,.11,.23,.34,.49,.65,.77,.9,1.06]:layer===1?[-.06,.14,.38,.58,.82,1.02]:[-.06,.25,.53,.73,.96,1.18];
    for (const [i,u] of peaks.entries()){
      const height=(.24+rnd()*.32)*h;
      const a=scale*(.14+.04*layer), x=u*w+eye*(3+layer*7);
      const y=bottom-height-(layer===1&&i===4?.24*h:0);
      const apex:Point=[x,y];
      let base:Point=[x-a,bottom], mid:Point=[x-a*.42,y+(bottom-y)*.42];
      for(let j=1;j<=12;j++){
        const t=j/6-1, depth=1-Math.abs(t);
        const xx=x+a*t+eye*depth*(4+layer*5);
        const foot:Point=[xx,bottom+rnd()*h*.12];
        const q=.24+rnd()*.34;
        const knee:Point=[x+(xx-x)*q+(rnd()-.5)*a*.16,y+q*(bottom-y)];
        const lit=j<6||j===8||j===10;
        face(lit?sun:j%3?ice:shade,apex,mid,knee);
        face(lit?light:j%2?shade:rock,mid,knee,foot);
        face(lit?j%2?ice:sun:j%2?rock:shade,base,mid,foot);
        base=foot;mid=knee;
      }
    }
    face(layer===0?"#b8d6e9":"#77a8c8",[0,bottom],[w,bottom],[w,h],[0,h])
  });
  for(let k=0;k<3;k++){
    const color=["#5086a7","#305e80","#193c58"][k];
    for(let i=-20;i<w+24;i+=2+k*2){
      const x=i+eye*(10+k*6), u=x/w;
      const y=h*(.93+k*.065-.23*Math.pow(2*u-1,2)+.037*Math.sin(13*u+k));
      const size=(.015+rnd()*.074)*(k+1)*Math.min(h,360);
      ctx.fillStyle=color;ctx.fillRect(x-1,y,10,h);
      for(let t=0;t<3;t++){
        const r=size*(.1+t*.045),b=y-size*(.44-t*.25);
        face(color,[x,b-size*.56],[x-r,b],[x+r,b]);
      }
    }
  }
}

export function Alpine(){
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const canvas=ref.current!, host=canvas.parentElement!, ctx=canvas.getContext("2d");
    if(!ctx)return;
    let frame=0, eye=0;
    function draw(){
      frame=0;
      const w=canvas.clientWidth,h=canvas.clientHeight,d=Math.min(devicePixelRatio,2);
      if(!w||!h)return;
      canvas.width=w*d;canvas.height=h*d;
      ctx!.scale(d,d);terrain(ctx!,w,h,eye)
    }
    const queue=()=>{if(!frame)frame=requestAnimationFrame(draw)};
    const resize=new ResizeObserver(queue);resize.observe(canvas);
    const move=(e:PointerEvent)=>{
      if(matchMedia("(prefers-reduced-motion: reduce)").matches||e.pointerType==="touch")return;
      const r=host.getBoundingClientRect();
      eye=.5-(e.clientX-r.left)/r.width;queue()
    };
    host.addEventListener("pointermove",move);
    return ()=>{resize.disconnect();host.removeEventListener("pointermove",move);cancelAnimationFrame(frame)}
  },[]);
  return <div className="alpine" aria-hidden><i/><canvas ref={ref}/></div>
}

export function Dossier({id,name,subtitle,children,previous,next,counter}:{
  id?:string;name:string;subtitle?:string;children?:ReactNode;previous?:()=>void;next?:()=>void;counter?:string
}){
  const [reading,setReading]=useState(false);
  const start=useRef(0);
  return <><div className="dossier" onPointerMove={e=>{
    if(e.pointerType==="touch")return;
    const r=e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--yaw",((e.clientX-r.left)/r.width-.5)*36+"deg");
    e.currentTarget.style.setProperty("--pitch",(.5-(e.clientY-r.top)/r.height)*24+"deg")
  }} onPointerLeave={e=>{e.currentTarget.removeAttribute("style")}}
    onTouchStart={e=>{start.current=e.touches[0].clientX}} onTouchEnd={e=>{
      const dx=e.changedTouches[0].clientX-start.current;
      if(Math.abs(dx)>48)(dx>0?previous:next)?.()
    }}>
    <div className="paper-stack" key={id||name}>
      <div className="folio-back"/><div className="folio-sheet"/>
      <div className="folio-face">
        <div className="flex items-center justify-between text-xs font-bold"><MountainSnow size={21}/> {id?"Résumé":"Opportunity"} <span>{counter}</span></div>
        {id?<div className="cover-button">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={'/api/portal/packages/'+id+'/cover'} alt="" onError={e=>{e.currentTarget.hidden=true}}/><span>Read résumé</span></div>:
          <div className="folio-cover"><MountainSnow size={48}/><strong>{subtitle||name}</strong></div>}
        <footer><strong>{name}</strong>{children}</footer>
        {id&&<button type="button" className="open-dossier" onClick={()=>setReading(true)} aria-label={'Read résumé for '+name}/>}
      </div>
    </div>
    {next&&<div className="deck-nav"><button aria-label="Previous match" onClick={previous}><ArrowLeft size={18}/></button><span>{counter}</span><button aria-label="Next match" onClick={next}><ArrowRight size={18}/></button></div>}
  </div>{id&&reading&&<Reader key={id} id={id} name={name} onClose={()=>setReading(false)}/>}</>
}

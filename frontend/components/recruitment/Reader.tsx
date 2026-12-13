"use client";

import {useEffect, useRef, useState} from "react";
import {ArrowLeft, ArrowRight, ExternalLink, X, ZoomIn, ZoomOut} from "lucide-react";

function Sheet({src,name,onCount}:{src:string;name:string;onCount:(count:number)=>void}){
  const [image,setImage]=useState("");
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    const abort=new AbortController();
    let url="";
    async function read(){
      const response=await fetch(src,{signal:abort.signal,cache:"no-store"});
      if(!response.ok)throw new Error();
      const blob=await response.blob();
      if(abort.signal.aborted)return;
      onCount(Number(response.headers.get("x-page-count"))||1);
      url=URL.createObjectURL(blob);
      setImage(url)
    }
    void read().catch(()=>{if(!abort.signal.aborted)setFailed(true)});
    return ()=>{abort.abort();if(url)URL.revokeObjectURL(url)}
  },[src,onCount]);
  if(failed)return <p role="alert">Preview unavailable. Open the original PDF above.</p>;
  if(!image)return <p role="status">Opening page…</p>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={image} alt={name} onError={()=>setFailed(true)}/>
}

export default function Reader({id,name,onClose}:{id:string;name:string;onClose:()=>void}){
  const modal=useRef<HTMLDialogElement>(null);
  const touch=useRef(0);
  const [page,setPage]=useState(1);
  const [count,setCount]=useState(1);
  const [zoom,setZoom]=useState(false);
  const [direction,setDirection]=useState(1);
  const base="/api/portal/packages/"+encodeURIComponent(id);
  useEffect(()=>{
    const dialog=modal.current!;
    dialog.showModal();
    return ()=>dialog.close()
  },[]);
  function turn(by:number){
    if(page+by<1||page+by>count)return;
    setDirection(by);setPage(page+by)
  }
  return <dialog className="reader" ref={modal} aria-label={"Résumé · "+name}
    onCancel={e=>{e.preventDefault();onClose()}}
    onClick={e=>{if(e.target===modal.current)onClose()}}
    onKeyDown={e=>{
      if(e.key==="ArrowLeft"||e.key==="ArrowRight"){
        e.preventDefault();turn(e.key==="ArrowLeft"?-1:1)
      }
    }}>
    <header>
      <strong>{name}</strong>
      <a href={base+"/pdf"} target="_blank" rel="noreferrer">PDF <ExternalLink size={14}/></a>
      <button aria-label={zoom?"Fit page":"Zoom in"} onClick={()=>setZoom(!zoom)}>{zoom?<ZoomOut/>:<ZoomIn/>}</button>
      <button aria-label="Close reader" onClick={onClose}><X/></button>
    </header>
    <div key={page} className="sheet-area" data-zoom={zoom} data-direction={direction}
      onTouchStart={e=>{touch.current=e.touches[0].clientX}}
      onTouchEnd={e=>{const dx=e.changedTouches[0].clientX-touch.current;if(!zoom&&Math.abs(dx)>50)turn(dx<0?1:-1)}}>
      <Sheet src={base+"/pages/"+page} name={name+" · Page "+page} onCount={setCount}/>
    </div>
    <footer><button aria-label="Previous page" disabled={page===1} onClick={()=>turn(-1)}><ArrowLeft/></button>
      <span aria-live="polite">Page {page} of {count}</span>
      <button aria-label="Next page" disabled={page===count} onClick={()=>turn(1)}><ArrowRight/></button>
    </footer>
  </dialog>
}

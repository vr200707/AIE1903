"use client";
import {useEffect,useRef,useState} from "react";
import {ArrowDown,ArrowUp,X} from "lucide-react";
import {input} from "@/lib/portal";

function Thumbnail({file}:{file:File}){
  const ref=useRef<HTMLImageElement>(null);
  useEffect(()=>{
    const url=URL.createObjectURL(file);if(ref.current)ref.current.src=url;
    return ()=>URL.revokeObjectURL(url);
  },[file]);
  // Local selections are not public assets.
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={ref} alt="" className="h-14 w-12 object-contain"/>;
}
export default function ProfileFiles({name,label,required=false,onSelection}:{name:"cv"|"document";label:string;required?:boolean;onSelection?:(present:boolean)=>void}){
  const ref=useRef<HTMLInputElement>(null),[pages,setPages]=useState<File[]>([]);
  const image=(f:File)=>/\.(jpe?g|png)$/i.test(f.name);
  useEffect(()=>{
    const form=ref.current?.form,reset=()=>{setPages([]);onSelection?.(false);};
    form?.addEventListener("reset",reset);return ()=>form?.removeEventListener("reset",reset);
  },[onSelection]);
  function update(files:File[]){
    const transfer=new DataTransfer();files.forEach(f=>transfer.items.add(f));
    if(ref.current)ref.current.files=transfer.files;
    setPages(files);onSelection?.(!!files.length);
  }
  function move(index:number,by:number){
    const next=[...pages];[next[index],next[index+by]]=[next[index+by],next[index]];update(next);
  }
  return <div className="min-w-0"><label className="block">{label}<input ref={ref} className={input} name={name} type="file" multiple required={required}
    accept={name==="cv"?".pdf,.png,.jpg,.jpeg":".pdf,.docx,.png,.jpg,.jpeg"}
    onChange={e=>{const added=Array.from(e.target.files??[]);if(added.length)
      update(added.every(image)&&pages.every(image)?[...pages,...added]:added);}}/></label>
    <ol className="space-y-1">{pages.map((file,i)=><li className="flex flex-wrap items-center gap-2 text-sm" key={`${i}-${file.name}`}>
      {image(file)&&<Thumbnail file={file}/>}<span className="min-w-0 break-all">{i+1}. {file.name}</span>
      <button type="button" className="p-1 disabled:opacity-30" aria-label={`Move up: ${file.name}`} title="Move up" disabled={i===0} onClick={()=>move(i,-1)}><ArrowUp size={16}/></button>
      <button type="button" className="p-1 disabled:opacity-30" aria-label={`Move down: ${file.name}`} title="Move down" disabled={i===pages.length-1} onClick={()=>move(i,1)}><ArrowDown size={16}/></button>
      <button type="button" className="p-1" aria-label={`Remove: ${file.name}`} title="Remove" onClick={()=>update(pages.filter((_,j)=>j!==i))}><X size={16}/></button>
    </li>)}</ol></div>;
}

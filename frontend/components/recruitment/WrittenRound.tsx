import {useState} from "react";
import {Check, Plus, RotateCcw, Trash2} from "lucide-react";
import {input,outline,pill,portal} from "@/lib/portal";

type Question={question_id:string;text:string};
type Props={questions:Question[];reviewer:boolean;root:string;account:string;busy:boolean;
  finish:(path:string,body?:unknown,method?:string)=>Promise<void>};

export default function WrittenRound({questions,reviewer,root,account,busy,finish}:Props){
  const key="written/"+account+root;
  const [draft,setDraft]=useState<Record<string,string>>(()=>{
    try{return JSON.parse(sessionStorage.getItem(key)||"{}")??{}}catch{return {}}
  });
  const [local,setLocal]=useState(true);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const [adding,setAdding]=useState(false);
  const [removing,setRemoving]=useState("");
  const [current,setCurrent]=useState(0);
  const path=root+"/recruitment";
  const values=questions.map(q=>draft[q.question_id]??(reviewer?q.text:""));
  const filled=values.filter(x=>x.trim()).length;
  const dirty=questions.filter((q,i)=>values[i].trim()!==q.text);
  const blocked=saving||busy;
  const valid=questions.length>0&&filled===questions.length;
  function update(id:string,value:string){
    const next={...draft,[id]:value};
    setDraft(next);
    try{sessionStorage.setItem(key,JSON.stringify(next));setLocal(true)}catch{setLocal(false)}
    setError("");
  }
  async function save(send:boolean){
    if(blocked||!valid)return;
    setSaving(true);setError("");
    try{
      if(reviewer){
        for(const q of dirty){
          await portal(path+"/questions/"+encodeURIComponent(q.question_id),"PATCH",{text:draft[q.question_id].trim()});
        }
        const latest=await portal<{questions:Question[]}>(path);
        if(latest.questions?.length!==questions.length||latest.questions.some((q,i)=>q.question_id!==questions[i].question_id||q.text!==values[i].trim())){
          throw new Error("The question list changed. Review it before sending.");
        }
        if(send)await portal(path+"/finalize","POST");
      }else{
        await portal(path+"/answers","POST",{answers:Object.fromEntries(questions.map((q,i)=>[q.question_id,values[i]]))});
      }
      try{sessionStorage.removeItem(key)}catch{}
      await finish(path,undefined,"GET");
      if(!send)setDraft({});
    }catch(e){setError(e instanceof Error?e.message:"Could not save. Your draft is still here.")}
    finally{setSaving(false)}
  }
  return <div className="written-round">
    <div className="written-meter">
      <strong>{reviewer?(dirty.length?dirty.length+" edited":"Ready to review"):filled+" of "+questions.length+" answered"}</strong>
      <div>{questions.map((q,i)=><button key={q.question_id} type="button" aria-label={"Go to question "+(i+1)}
        aria-current={current===i?"step":undefined} data-filled={!!values[i].trim()} onClick={()=>{
          setCurrent(i);document.getElementById("written-"+i)?.focus();
        }}>{i+1}</button>)}</div>
    </div>
    {questions.map((q,i)=><div className="written-item" key={q.question_id}>
      <label htmlFor={"written-"+i}><b>{String(i+1).padStart(2,"0")}</b>{reviewer?"Question "+(i+1):q.text}</label>
      <textarea className={input} id={"written-"+i} rows={reviewer?2:4} disabled={blocked} maxLength={reviewer?1200:6000} onFocus={()=>setCurrent(i)}
        value={values[i]} onChange={e=>update(q.question_id,e.target.value)} placeholder={reviewer?"Write a question":"Write your answer…"}/>
      <div className="written-meta">
        <span>{values[i].length} / {reviewer?1200:6000}</span>
        {reviewer&&values[i]!==q.text&&<button disabled={blocked} onClick={()=>update(q.question_id,q.text)}><RotateCcw size={14}/>Reset</button>}
        {reviewer&&questions.length>1&&(removing===q.question_id?<><button disabled={blocked} onClick={()=>setRemoving("")}>Keep</button>
          <button disabled={blocked} onClick={async()=>{await finish(path+"/questions/"+encodeURIComponent(q.question_id),undefined,"DELETE");setRemoving("");setCurrent(0)}}>Confirm removal</button></>:
          <button disabled={blocked} onClick={()=>setRemoving(q.question_id)}><Trash2 size={14}/>Remove</button>)}
      </div>
    </div>)}
    {reviewer&&(adding||draft.extra?<div className="written-item">
      <textarea aria-label="New question" maxLength={1200} className={input} value={draft.extra||""} onChange={e=>update("extra",e.target.value)}/>
      <div className="written-meta"><button disabled={blocked} onClick={()=>{update("extra","");setAdding(false)}}>Cancel</button>
      <button disabled={blocked||!draft.extra?.trim()} onClick={async()=>{
        setSaving(true);
        try{await portal(path+"/questions","POST",{text:draft.extra.trim()});update("extra","");setAdding(false);await finish(path,undefined,"GET")}
        catch(e){setError(String(e))}finally{setSaving(false)}
      }}>Add to list</button></div>
    </div>:<button className={outline+" inline-flex items-center gap-2"} onClick={()=>setAdding(true)}><Plus size={16}/>Add question</button>)}
    {error&&<p role="alert" className="text-rose-800">{error}</p>}
    <div className="written-foot">
      <span aria-live="polite">{saving?"Saving…":!local?"Draft storage unavailable":draft.extra?"Add or discard the new question":Object.keys(draft).length?"Draft saved in this tab":reviewer?"Finalize to send to the candidate":"Complete all answers to submit"}</span>
      {reviewer&&dirty.length>0&&<button className={outline} disabled={blocked||!valid} onClick={()=>save(false)}>Save edits</button>}
      <button className={pill} disabled={blocked||!valid||!!draft.extra||!!removing} onClick={()=>save(true)}><Check size={16}/>{reviewer?dirty.length?"Save & finalize":"Finalize questions":"Submit answers"}</button>
    </div>
  </div>
}

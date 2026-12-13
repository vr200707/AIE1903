import { useState } from "react";
import { Alpine } from "./Alpine";
import Cabin from "./Cabin";
import { Check, Clock3, Lock, X } from "lucide-react";
import { appointmentPhase, recruitmentProgress, type InterviewMilestone } from "@/lib/recruitment-progress";
import { outline } from "@/lib/portal";

const steps = [
  {name: "Contact", unlock: ""},
  {name: "Written questions", unlock: "After the request is accepted"},
  {name: "Schedule", unlock: "After written answers are submitted"},
  {name: "Interview", unlock: "After the proposed time is confirmed"},
  {name: "Recording review", unlock: "After recordings are submitted"},
  {name: "Report", unlock: "After the reviewer publishes the report"},
];

export default function ProgressTimeline({status, reviewer, interviews,overview,children,appointment,automated,now=0}: {
  automated?:string;
  appointment?:{id:string;interview_at?:string;location?:string};now?:number;
  children?:React.ReactNode;
  overview?:{id:string;candidate_name:string;reviewer_name:string};
  status: string;
  reviewer: boolean;
  interviews: (InterviewMilestone & {id: string})[];
}) {
  const [preview,setPreview]=useState<number>();
  const progress = recruitmentProgress(status, reviewer, interviews);
  const auto=automated&&["analysing","draft","published","paused","quota"].includes(automated);
  if(auto&&progress.current<5){
    progress.current=automated==="published"?5:4;
    progress.next=automated==="published"?"Interview report published.":automated==="draft"?"AI notes are ready for review.":automated==="paused"||automated==="quota"?"Automatic sync paused.":"Preparing the interview report.";
    progress.action="View debrief";
  }
  const published = interviews.find(interview => interview.revision > 0);
  const recorded = interviews.find(interview => interview.recordings_submitted);
  const phase=appointmentPhase(appointment?.interview_at,now);
  const elapsed=progress.current===3&&phase==="elapsed"&&appointment;
  const join=progress.current===3&&(phase==="soon"||phase==="live")&&appointment?.location?.startsWith("https://")?appointment.location:null;
  const upload=elapsed&&reviewer&&automated!=="waiting"?(interviews[0]?"/seminar?session="+encodeURIComponent(interviews[0].id):"/seminar?contact="+encodeURIComponent(appointment.id)):null;
  const hint=elapsed&&automated==="waiting"?"Waiting for the cloud transcript.":elapsed?(reviewer?"The scheduled time has passed. Attach authorized recordings for review.":"The scheduled time has passed. Published reports will appear here."):join?"Your meeting room is ready.":progress.next;
  const action = auto?"#debrief":status==="start"?"/recruitment":overview?"/recruitment?contact="+overview.id:progress.current===2||progress.current===3?"#meeting":progress.current === 5 && published
    ? `/seminar?session=${encodeURIComponent(published.id)}${reviewer ? "&step=5" : ""}`
    : progress.current === 4 && recorded ? `/seminar?session=${encodeURIComponent(recorded.id)}`
      : progress.current === 0 ? "#contact-response" : "#interview";

  const inspect=preview??progress.current;
  return <section aria-label="Recruitment timeline" className="journey">
    <div className="route-scene">
      <Alpine/>
      <header><h2>Recruitment timeline</h2><span>{progress.closed?"Closed":steps[progress.current].name} · {progress.current+1} / 6</span></header>
      <ol className="route">
        {steps.map((step,index)=>{
          const current=index===progress.current;
          const closed=current&&progress.closed;
          const done=index<progress.current||(current&&index===5);
          const Icon=closed?X:done?Check:current?Clock3:Lock;
          return <li key={step.name} data-state={closed?"closed":done?"done":current?"current":"locked"} aria-current={current?"step":undefined}>
            <button aria-pressed={inspect===index} onClick={()=>setPreview(index===inspect||index===progress.current?undefined:index)}>
              <span className="station"><Icon size={18}/></span>
              <span className="stop-label">{step.name}</span>
              <span className="sr-only">{closed?"Closed":done?"Complete":current?"Current":"Locked"}</span>
            </button>
          </li>
        })}
        <li aria-hidden className="gondola" style={{left:((inspect+.5)/6*100)+"%"}}><Cabin/></li>
      </ol>
    </div>
    <div className="route-help" aria-live="polite">
      <div><b>{inspect===progress.current?overview?(reviewer?overview.candidate_name:overview.reviewer_name):"Next step":steps[inspect].name}</b>
        <p>{inspect===progress.current?hint:inspect<progress.current?"Complete":progress.closed?"This process has closed.":steps[inspect].unlock}</p></div>
      {inspect===2&&progress.current===1?<a className="peak-button" href="#meeting">{reviewer?"Preview times":"Share availability"}</a>:inspect!==progress.current?<button className={outline} onClick={()=>setPreview(undefined)}>Return to current step</button>:
        upload?<a className="peak-button" href={upload}>{interviews[0]?"Resume upload":"Add recordings"}</a>:
        join?<a className="peak-button" href={join} target="_blank" rel="noopener noreferrer">Join meeting</a>:
        !elapsed&&progress.action&&<a className="peak-button" href={action}>{progress.action}</a>}
    </div>
    {children}
  </section>;
}

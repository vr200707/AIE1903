import type { Person } from "./portal";

export type Faculty = {id:string;name:string;url:string|null;status:string;title:string|null;summary:string;keywords:string[];institution:string;position:string;directions:string[];last_error:string};
export type Candidate = Person & {packages:{id:string; filename:string; analysis_status:string;analysis_error:string|null}[]};
export type Round = {id:string;name:string;generation:"generating"|"ready"|"failed"|"ended";ended:boolean;finished:boolean;window_start:number;window_end:number;minutes:number;capacity:number;retries:number};
export type RequestRow = {id:string;package:string;round_id:string;round_name:string;candidate:string;candidate_name:string;
  reviewer:string|null;reviewer_name:string|null;reason:string;closure?:string;confidence:string;status:string;attempt:number;retries:number;
  window_start:number;window_end:number;minutes:number;candidate_response:string|null;reviewer_response:string|null;
  options:number[];expired:boolean;recommended:number|null;scheduled:number|null;seminar_id:string|null};
export type Invitation = RequestRow & {decision:string|null;slots:number[]};
export type Notice = {id:string;subject:string;body:string;path:string;seen:number;created:string};
export type Smtp = {configured:boolean;smtp_host:string;smtp_port:number;username:string;tls:boolean;from_email:string;frontend_url:string};
export type Delivery = {id:string;recipient:string;subject:string;status:string;error:string|null;attempts:number};

export function afterSignIn(role:Person["role"], next:string|null) {
  if (next && (next==="/faculty" || /^\/faculty\/[a-f0-9]{32}$/.test(next) ||
    /^\/profiles\/[a-f0-9]{32}(?:\?note=[a-f0-9]{32})?$/.test(next) ||
    (role!=="manager" && /^\/recruitment\?(?:contact|conversation)=[a-f0-9]{32}(?:#interview|#evidence-review)?$/.test(next)) ||
    (role==="candidate" && next==="/personal-profile") ||
    (role==="reviewer" && /^\/career-model\?contact=[a-f0-9]{32}$/.test(next)) ||
    (role!=="manager" && (/^\/requests\/[a-f0-9]{32}$/.test(next) || /^\/seminar\?session=sem_[a-f0-9]{32}$/.test(next))) ||
    (role!=="manager" && ["/seminar","/seminar?tab=invitations"].includes(next)) ||
    (role==="manager" && (/^\/manager\/results(?:\/[a-f0-9]{32}|\?round=[a-f0-9]{32})$/.test(next) ||
      /^\/manager(?:\/(?:matching|email|results|seminars|candidates|reviewers))?$/.test(next))))) return next;
  return role==="manager"?"/manager":"/recruitment";
}

export const localInput = (seconds:number)=>new Date((seconds+8*3600)*1000).toISOString().slice(0,16);
export const fromInput = (value:string)=>Date.parse(value+":00+08:00")/1000;
export const timeLabel = (seconds:number)=>localInput(seconds).replace("T"," ");
export const stateLabel = (value:string)=>value.replaceAll("_"," ");
export function daySlots(start:number,end:number,day:string,now:number) {
  const midnight=fromInput(day+"T00:00");
  return Array.from({length:48},(_,i)=>midnight+i*1800).filter(s=>s>=start && s<end && s>now);
}

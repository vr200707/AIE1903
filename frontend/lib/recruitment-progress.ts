export type InterviewMilestone = {
  recordings_submitted: boolean;
  revision: number;
};

type Progress = {
  current: number;
  next: string;
  action?: string;
  closed?: boolean;
};

export function recruitmentProgress(status: string, reviewer: boolean, interviews: InterviewMilestone[] = []): Progress {
  if (status === "start") return {current:0,next:reviewer?"Invite a candidate from Market to begin.":"Apply for a job in Market to begin.",action:"Open Market"};
  if (status === "application_declined" || status === "invitation_declined") {
    return {current: 0, next: status === "application_declined" ? "Application declined" : "Invitation declined", closed: true};
  }
  if (status === "application_pending") {
    return reviewer
      ? {current: 0, next: "Review the candidate’s application.", action: "Review application"}
      : {current: 0, next: "Waiting for the company to respond to your application."};
  }
  if (status === "invitation_pending") {
    return reviewer
      ? {current: 0, next: "Waiting for the candidate to respond to your invitation."}
      : {current: 0, next: "Accept or decline the invitation to continue.", action: "Respond to invitation"};
  }
  if (status === "interview_confirmed" || status === "scheduled") {
    if (interviews.some(interview => interview.revision > 0)) {
      return {current: 5, next: "The interview report is available.", action: "Open report"};
    }
    if (interviews.some(interview => interview.recordings_submitted)) {
      return {current: 4, next: reviewer ? "Review the recordings and publish the report." : "Waiting for the reviewer to publish the report.",
        action: reviewer ? "Review recordings" : undefined};
    }
    return {current: 3, next: reviewer ? "Join the interview at the confirmed time." : "Attend at the confirmed time and location.",
      action: "View interview details"};
  }
  if (status === "interview_invited") {
    return reviewer ? {current: 2, next: "Check availability while the candidate reviews your times."}
      : {current: 2, next: "Review and confirm the proposed time.", action: "Review proposed time"};
  }
  if (status === "interview_expired") {
    return reviewer ? {current: 2, next: "The previous time expired. Propose a new time.", action: "Propose a new time"}
      : {current: 2, next: "The previous time expired. Waiting for a new proposal."};
  }
  if (status === "answers_submitted" || status === "scheduling") {
    return reviewer
      ? {current: 2, next: "Review the written answers and propose an interview time.", action: "Review answers and schedule"}
      : {current: 2, next: "Share times that work for you.", action:"Choose times"};
  }
  if (status === "question_review") {
    return reviewer ? {current: 1, next: "Review and finalize the written questions.", action: "Review questions"}
      : {current: 1, next: "The reviewer is preparing your written questions."};
  }
  if (status === "awaiting_answers") {
    return reviewer ? {current: 1, next: "Waiting for the candidate’s written answers."}
      : {current: 1, next: "Answer the written questions to unlock scheduling.", action: "Answer questions"};
  }
  return {current: 1, next: "The system is preparing the written questions."};
}

export function appointmentPhase(start:string|undefined,now:number){
  const remaining=start?Date.parse(start)-now:NaN;
  if(!Number.isFinite(remaining))return "unknown";
  if(remaining<=-45*60000)return "elapsed";
  if(remaining<=0)return "live";
  if(remaining<=60*60000)return "soon";
  return "upcoming";
}

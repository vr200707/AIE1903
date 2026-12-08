import {Reviewers} from "@/components/coordination/Directory";

export default function Page(){
  return <main className="coord"><header><small>Recruitment</small><h1>Reviewer directory</h1></header><Reviewers publicDirectory/></main>;
}

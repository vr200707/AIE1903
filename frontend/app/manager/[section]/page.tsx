import { notFound, redirect } from "next/navigation";
import { Candidates, Reviewers } from "@/components/coordination/Directory";
import RoundDesk from "@/components/coordination/RoundDesk";
import { Results } from "@/components/coordination/Results";
import EmailSettings from "@/components/coordination/EmailSettings";

const screens = {
  candidates:["Candidates",<Candidates key="c"/>],reviewers:["Reviewers",<Reviewers key="v"/>],
  matching:["Seminar coordination",<RoundDesk key="m"/>],
  results:["Seminar results",<Results key="r"/>],email:["Email settings",<EmailSettings key="e"/>],
} as const;
export default async function Page({params}:{params:Promise<{section:string}>}){
  const {section}=await params;
  if(section==="seminars")redirect("/manager/matching");
  if(!Object.hasOwn(screens,section))notFound();
  const [title,screen]=screens[section as keyof typeof screens];
  return <main className="coord"><header><small>Seminar Manager workspace</small><h1>{title}</h1></header>{screen}</main>;
}

import { Report } from "@/components/coordination/Results";
export default async function Page({params}:{params:Promise<{id:string}>}){
  return <Report id={(await params).id}/>;
}

"use client";
import {use} from "react";
import ProfilePage from "../../page";
import {NotesProvider} from "@/components/ProfileNotes";

export default function Page({params}:{params:Promise<{id:string}>}){
  const {id}=use(params);
  return <NotesProvider key={id} id={id}><ProfilePage/></NotesProvider>;
}

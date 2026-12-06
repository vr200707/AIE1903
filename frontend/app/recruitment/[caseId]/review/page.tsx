import { redirect } from "next/navigation";

export default async function ReviewLink({
  params,
  searchParams,
}: {
  params: Promise<{ caseId: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const { caseId } = await params;
  const { token } = await searchParams;
  const query = new URLSearchParams({ case: caseId });
  if (token) query.set("token", token);
  redirect("/recruitment?" + query.toString());
}

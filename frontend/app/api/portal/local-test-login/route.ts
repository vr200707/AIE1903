import { readFile } from "node:fs/promises";

const localHost = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/;

export async function POST(request: Request) {
  const accountFile = process.env.LOCAL_TEST_ACCOUNTS_FILE;
  const host = request.headers.get("host") ?? "";
  if (process.env.NODE_ENV !== "development" || process.env.NEXT_PUBLIC_LOCAL_TEST_LOGIN !== "1" ||
      !accountFile || !localHost.test(host) || request.headers.get("origin") !== `http://${host}`) {
    return new Response(null, { status: 404 });
  }

  const role = new URL(request.url).searchParams.get("role");
  if (role !== "candidate" && role !== "reviewer" && role !== "manager") {
    return new Response(null, { status: 404 });
  }

  try {
    const backend = new URL(process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8000");
    if (backend.protocol !== "http:" || !localHost.test(backend.host)) {
      return new Response(null, { status: 404 });
    }
    const accounts = JSON.parse(await readFile(accountFile, "utf8"));
    const credentials = accounts[role];
    if (typeof credentials?.email !== "string" || typeof credentials?.password !== "string") {
      return Response.json({ detail: "This local test account is not configured." }, { status: 503 });
    }
    const result = await fetch(new URL("/api/portal/login", backend), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role, email: credentials.email, password: credentials.password }),
      cache: "no-store",
      redirect: "error",
    });
    const cookie = result.headers.get("set-cookie");
    if (!result.ok || !cookie) {
      return Response.json({ detail: "The local test account could not sign in." }, { status: 503 });
    }
    return Response.json({ ok: true }, { headers: { "Set-Cookie": cookie, "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ detail: "Local test sign-in is currently unavailable." }, { status: 503 });
  }
}

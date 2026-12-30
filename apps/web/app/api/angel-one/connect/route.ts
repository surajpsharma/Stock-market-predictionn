import { createClient } from "@supabase/supabase-js";
import { createHmac } from "node:crypto";
import { networkInterfaces } from "node:os";
import { NextRequest, NextResponse } from "next/server";
import { isAngelOwner } from "../owner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ANGEL_LOGIN_URL =
  "https://apiconnect.angelone.in/rest/auth/angelbroking/user/v1/loginByPassword";
const ANGEL_PROFILE_URL =
  "https://apiconnect.angelone.in/rest/secure/angelbroking/user/v1/getProfile";

function decodeBase32(value: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const normalized = value.toUpperCase().replace(/[=\s-]/g, "");
  let bits = "";
  for (const character of normalized) {
    const index = alphabet.indexOf(character);
    if (index < 0) throw new Error("Invalid TOTP secret format.");
    bits += index.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let offset = 0; offset + 8 <= bits.length; offset += 8) {
    bytes.push(Number.parseInt(bits.slice(offset, offset + 8), 2));
  }
  return Buffer.from(bytes);
}

function generateTotp(secret: string, now = Date.now()): string {
  const counter = BigInt(Math.floor(now / 30_000));
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(counter);
  const digest = createHmac("sha1", decodeBase32(secret)).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

function runtimeNetworkIdentity() {
  let localIp: string | undefined;
  let macAddress: string | undefined;
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      if (!localIp) localIp = entry.address;
      if (!macAddress && /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i.test(entry.mac) &&
          entry.mac !== "00:00:00:00:00:00") {
        macAddress = entry.mac;
      }
    }
  }
  return { localIp, macAddress };
}

function safeProfile(data: unknown) {
  if (!data || typeof data !== "object") return {};
  const profile = data as Record<string, unknown>;
  const allowed = ["name", "email", "exchanges", "products", "broker"];
  return Object.fromEntries(
    allowed
      .filter((key) => typeof profile[key] === "string" || Array.isArray(profile[key]))
      .map((key) => [key, profile[key]]),
  );
}

export async function POST(request: NextRequest) {
  // The browser must send its Supabase access token; broker credentials stay server-side.
  const authorization = request.headers.get("authorization") ?? "";
  const accessToken = authorization.startsWith("Bearer ")
    ? authorization.slice(7).trim()
    : "";
  if (!accessToken) {
    return NextResponse.json({ error: "Please sign in before connecting Angel One." }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    return NextResponse.json({ error: "Supabase authentication is not configured." }, { status: 503 });
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await supabase.auth.getUser(accessToken);
  if (authError || !authData.user) {
    return NextResponse.json({ error: "Your sign-in session is invalid. Please sign in again." }, { status: 401 });
  }

  if (!isAngelOwner(authData.user.email)) {
    return NextResponse.json({ error: "This account is not allowed to use the broker connection." }, { status: 403 });
  }

  const apiKey = process.env.ANGEL_API_KEY;
  const clientCode = process.env.ANGEL_CLIENT_CODE;
  const pin = process.env.ANGEL_PIN;
  const totpSecret = process.env.ANGEL_TOTP_SECRET;
  const publicIp = process.env.ANGEL_PUBLIC_IP;
  if (!apiKey || !clientCode || !pin || !totpSecret || !publicIp) {
    return NextResponse.json(
      { error: "Angel One setup is incomplete. Check the server-side Vercel environment variables." },
      { status: 503 },
    );
  }

  const { localIp, macAddress } = runtimeNetworkIdentity();
  if (!localIp || !macAddress) {
    return NextResponse.json(
      { error: "This hosting runtime did not provide the network identity required by Angel One. Connection was not attempted." },
      { status: 503 },
    );
  }

  try {
    const totp = generateTotp(totpSecret);
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-UserType": "USER",
      "X-SourceID": "WEB",
      "X-ClientLocalIP": localIp,
      "X-ClientPublicIP": publicIp,
      "X-MACAddress": macAddress,
      "X-PrivateKey": apiKey,
    };

    const loginResponse = await fetch(ANGEL_LOGIN_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({ clientcode: clientCode, password: pin, totp }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const loginPayload = await loginResponse.json().catch(() => null);
    const loginData = loginPayload && typeof loginPayload === "object"
      ? (loginPayload as Record<string, unknown>).data as Record<string, unknown> | undefined
      : undefined;
    const jwtToken = typeof loginData?.jwtToken === "string" ? loginData.jwtToken : "";
    if (!loginResponse.ok || !jwtToken) {
      const brokerMessage =
        loginPayload && typeof loginPayload === "object" &&
        typeof (loginPayload as Record<string, unknown>).message === "string"
          ? String((loginPayload as Record<string, unknown>).message)
          : "Angel One rejected the login request.";
      return NextResponse.json({ error: brokerMessage }, { status: 502 });
    }

    const profileResponse = await fetch(ANGEL_PROFILE_URL, {
      method: "GET",
      headers: { ...headers, Authorization: `Bearer ${jwtToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const profilePayload = await profileResponse.json().catch(() => null);
    const profileRoot = profilePayload && typeof profilePayload === "object"
      ? profilePayload as Record<string, unknown>
      : {};
    if (!profileResponse.ok || profileRoot.status !== true) {
      return NextResponse.json(
        { error: "Angel One login returned a token, but profile verification failed. Please retry." },
        { status: 502 },
      );
    }

    const response = NextResponse.json({
      connected: true,
      profile: safeProfile(profileRoot.data),
      message: "Angel One account authenticated. Read-only connection verified.",
    });
    response.cookies.set("angel_one_session", jwtToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/api/angel-one",
      maxAge: 4 * 60 * 60,
    });
    return response;
  } catch {
    // Never log credentials, TOTP values, broker tokens, or raw broker responses.
    return NextResponse.json(
      { error: "Could not complete Angel One verification. Check the connection and try again." },
      { status: 502 },
    );
  }
}


export async function DELETE(request: NextRequest) {
  const authorization = request.headers.get("authorization") ?? "";
  const accessToken = authorization.startsWith("Bearer ")
    ? authorization.slice(7).trim()
    : "";
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!accessToken || !supabaseUrl || !supabaseAnonKey) {
    return NextResponse.json({ error: "Sign-in required." }, { status: 401 });
  }
  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.auth.getUser(accessToken);
  if (error || !data.user) {
    return NextResponse.json({ error: "Your sign-in session is invalid." }, { status: 401 });
  }
  const response = NextResponse.json({ connected: false });
  response.cookies.set("angel_one_session", "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/angel-one",
    maxAge: 0,
  });
  return response;
}

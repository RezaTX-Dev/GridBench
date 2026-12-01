import { createHash, randomBytes, scrypt as nodeScrypt, timingSafeEqual } from "node:crypto";
import { parse as parseCookieHeader } from "cookie";
import type { Request, Response, NextFunction } from "express";
import type { User } from "../../drizzle/schema";
import * as db from "../db";
import { sdk } from "../_core/sdk";

export const PASSWORD_SESSION_COOKIE = "gridbench_session";
export const PASSWORD_SESSION_MS = 14 * 24 * 60 * 60 * 1000;
const SCRYPT_KEY_BYTES = 64;

function derivePassword(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    nodeScrypt(password, salt, SCRYPT_KEY_BYTES, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => {
      if (error) return reject(error);
      resolve(key as Buffer);
    });
  });
}

export function hashSessionToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function createSessionToken() {
  return randomBytes(32).toString("base64url");
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const derived = await derivePassword(password, salt);
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string) {
  const [salt, expectedHex] = stored.split(":");
  if (!salt || !/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{128}$/.test(expectedHex ?? "")) return false;
  const actual = await derivePassword(password, salt);
  const expected = Buffer.from(expectedHex, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function getRequestUser(req: Request): Promise<User | null> {
  try {
    const cookies = parseCookieHeader(req.headers.cookie ?? "");
    const token = cookies[PASSWORD_SESSION_COOKIE];
    if (token && token.length <= 256) {
      const user = await db.getUserBySessionHash(hashSessionToken(token));
      if (user) return user;
    }
  } catch (error) {
    console.warn("[Auth] Password session lookup failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    return await sdk.authenticateRequest(req);
  } catch {
    return null;
  }
}

export function isApprovedUser(user: User | null | undefined): boolean {
  return Boolean(user && user.accessStatus === "approved");
}

export function setPasswordSessionCookie(res: Response, token: string) {
  res.cookie(PASSWORD_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/",
    maxAge: PASSWORD_SESSION_MS,
  });
}

export function clearPasswordSessionCookie(res: Response) {
  res.clearCookie(PASSWORD_SESSION_COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/",
  });
}

export function requireApprovedUser(req: Request, res: Response, next: NextFunction) {
  void getRequestUser(req).then(user => {
    if (!user) return res.status(401).json({ error: "Sign in to access GridBench." });
    if (!isApprovedUser(user)) {
      const status = user.accessStatus === "rejected" ? "rejected" : "pending";
      return res.status(403).json({ error: status === "rejected" ? "This account was not approved for GridBench." : "Your account is awaiting administrator approval.", status });
    }
    (req as Request & { gridBenchUser?: User }).gridBenchUser = user;
    next();
  }).catch(error => {
    console.error("[Auth] Access check failed:", error);
    res.status(503).json({ error: "Could not verify account access." });
  });
}

export function requireAdminUser(req: Request, res: Response, next: NextFunction) {
  void getRequestUser(req).then(user => {
    if (!user) return res.status(401).json({ error: "Sign in to access administration." });
    if (!isApprovedUser(user) || user.role !== "admin") return res.status(403).json({ error: "Administrator access is required." });
    (req as Request & { gridBenchUser?: User }).gridBenchUser = user;
    next();
  }).catch(error => {
    console.error("[Auth] Admin check failed:", error);
    res.status(503).json({ error: "Could not verify administrator access." });
  });
}

export function requestUser(req: Request) {
  return (req as Request & { gridBenchUser?: User }).gridBenchUser ?? null;
}

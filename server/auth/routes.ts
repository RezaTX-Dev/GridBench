import { parse as parseCookieHeader } from "cookie";
import type { Express, NextFunction, Request, Response } from "express";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "../_core/cookies";
import * as db from "../db";
import {
  clearPasswordSessionCookie,
  createSessionToken,
  getRequestUser,
  hashPassword,
  hashSessionToken,
  PASSWORD_SESSION_MS,
  PASSWORD_SESSION_COOKIE,
  requireAdminUser,
  setPasswordSessionCookie,
  verifyPassword,
} from "./session";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const authAttempts = new Map<string, { count: number; resetAt: number }>();

function rateLimitAuth(req: Request, res: Response, next: NextFunction) {
  const key = req.ip || req.socket.remoteAddress || "unknown";
  const now = Date.now();
  for (const [ip, value] of authAttempts) if (value.resetAt <= now) authAttempts.delete(ip);
  const current = authAttempts.get(key);
  if (current && current.resetAt > now && current.count >= 12) {
    res.setHeader("Retry-After", String(Math.ceil((current.resetAt - now) / 1000)));
    return res.status(429).json({ error: "Too many account requests. Try again later." });
  }
  authAttempts.set(key, current && current.resetAt > now ? { ...current, count: current.count + 1 } : { count: 1, resetAt: now + 15 * 60 * 1000 });
  next();
}

function sameOrigin(req: Request, res: Response, next: NextFunction) {
  const origin = req.get("origin");
  if (!origin) return res.status(403).json({ error: "A same-origin request is required." });
  const host = (req.get("x-forwarded-host") ?? req.get("host") ?? "").split(",")[0].trim();
  const proto = (req.get("x-forwarded-proto") ?? (req.secure ? "https" : "http")).split(",")[0].trim();
  try {
    if (!host || new URL(origin).origin !== `${proto}://${host}`) return res.status(403).json({ error: "A same-origin request is required." });
    const referer = req.get("referer");
    if (referer && new URL(referer).origin !== origin) return res.status(403).json({ error: "A same-origin request is required." });
  } catch {
    return res.status(403).json({ error: "A same-origin request is required." });
  }
  next();
}

function normalizeEmail(value: unknown) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function validPassword(value: unknown): value is string {
  return typeof value === "string" && value.length >= 12 && value.length <= 128;
}

function publicUser(user: Awaited<ReturnType<typeof getRequestUser>>, hasPassword: boolean) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    accessStatus: user.accessStatus,
    loginMethod: user.loginMethod,
    hasPassword,
  };
}

export function registerAccountRoutes(app: Express) {
  app.get("/api/auth/me", async (req, res) => {
    try {
      const user = await getRequestUser(req);
      if (!user) return res.json({ user: null });
      const hasPassword = await db.hasPasswordCredential(user.id);
      res.json({ user: publicUser(user, hasPassword) });
    } catch (error) {
      console.error("[Auth] Could not load account:", error);
      res.status(503).json({ error: "Account service is temporarily unavailable." });
    }
  });

  app.post("/api/auth/register", sameOrigin, rateLimitAuth, async (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 120) : "";
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;
    if (!name || !EMAIL_RE.test(email) || email.length > 320 || !validPassword(password)) {
      return res.status(400).json({ error: "Enter a name, a valid email address, and a password of 12–128 characters." });
    }
    try {
      await db.createPasswordAccount({ name, email, passwordHash: await hashPassword(password) });
      return res.status(201).json({ status: "pending", message: "Account created. An administrator must approve access before you can enter GridBench." });
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code === "ER_DUP_ENTRY") return res.status(409).json({ error: "An account with that email already exists." });
      console.error("[Auth] Registration failed:", error);
      return res.status(503).json({ error: "Could not create the account. Please try again later." });
    }
  });

  app.post("/api/auth/login", sameOrigin, rateLimitAuth, async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;
    if (!EMAIL_RE.test(email) || email.length > 320 || typeof password !== "string" || password.length > 128) {
      return res.status(400).json({ error: "Enter a valid email address and password." });
    }
    try {
      const account = await db.getPasswordAccountByEmail(email);
      const valid = account ? await verifyPassword(password, account.passwordHash) : await verifyPassword(password, "00000000000000000000000000000000:" + "0".repeat(128));
      if (!account || !valid) return res.status(401).json({ error: "Invalid email or password." });
      if (account.user.accessStatus !== "approved") {
        const status = account.user.accessStatus === "rejected" ? "rejected" : "pending";
        return res.status(403).json({ status, error: status === "pending" ? "Your account is awaiting administrator approval." : "This account was not approved for GridBench." });
      }
      const token = createSessionToken();
      await db.createPasswordSession(account.user.id, hashSessionToken(token), new Date(Date.now() + PASSWORD_SESSION_MS));
      await db.updateUserLastSignedIn(account.user.id);
      setPasswordSessionCookie(res, token);
      return res.json({ user: publicUser({ ...account.user, email }, true) });
    } catch (error) {
      console.error("[Auth] Login failed:", error);
      return res.status(503).json({ error: "Account service is temporarily unavailable." });
    }
  });

  app.post("/api/auth/password", sameOrigin, async (req, res) => {
    const user = await getRequestUser(req);
    if (!user || user.accessStatus !== "approved") return res.status(401).json({ error: "Sign in through Manus and verify account approval before linking a password." });
    const email = normalizeEmail(req.body?.email || user.email);
    const password = req.body?.password;
    if (!EMAIL_RE.test(email) || email.length > 320 || !validPassword(password)) {
      return res.status(400).json({ error: "Enter a valid email address and a password of 12–128 characters." });
    }
    if (user.email && normalizeEmail(user.email) !== email) {
      return res.status(400).json({ error: "Use the email address already linked to your Manus account." });
    }
    try {
      await db.setPasswordCredential(user.id, email, await hashPassword(password));
      return res.json({ message: "Password login is now linked to this account." });
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code === "ER_DUP_ENTRY") return res.status(409).json({ error: "That email is already linked to another account." });
      console.error("[Auth] Password link failed:", error);
      return res.status(503).json({ error: "Could not link password login." });
    }
  });

  app.post("/api/auth/logout", sameOrigin, async (req, res) => {
    try {
      const cookies = parseCookieHeader(req.headers.cookie ?? "");
      const token = cookies[PASSWORD_SESSION_COOKIE];
      if (token) await db.deletePasswordSession(hashSessionToken(token));
    } catch (error) {
      console.warn("[Auth] Session revocation failed:", error instanceof Error ? error.message : String(error));
    }
    clearPasswordSessionCookie(res);
    res.clearCookie(COOKIE_NAME, { ...getSessionCookieOptions(req), maxAge: -1 });
    return res.json({ success: true });
  });

  app.get("/api/auth/admin/users", requireAdminUser, async (_req, res) => {
    try {
      res.json({ users: await db.listPendingUsers() });
    } catch (error) {
      console.error("[Auth] Could not list pending users:", error);
      res.status(503).json({ error: "Account service is temporarily unavailable." });
    }
  });

  app.post("/api/auth/admin/users/:id/decision", sameOrigin, requireAdminUser, async (req, res) => {
    const id = Number(req.params.id);
    const decision = req.body?.decision;
    if (!Number.isInteger(id) || id < 1 || typeof decision !== "string" || !["approve", "reject"].includes(decision)) {
      return res.status(400).json({ error: "Choose a valid account and approval decision." });
    }
    try {
      const ok = await db.setUserAccessStatus(id, decision === "approve" ? "approved" : "rejected");
      if (!ok) return res.status(409).json({ error: "This account is no longer pending or cannot be changed." });
      return res.json({ success: true });
    } catch (error) {
      console.error("[Auth] Approval decision failed:", error);
      return res.status(503).json({ error: "Account service is temporarily unavailable." });
    }
  });
}

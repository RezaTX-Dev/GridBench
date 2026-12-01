import { and, desc, eq, inArray, lt, gt } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import { ComparisonRun, InsertUser, comparisonRuns, studyConfigs, userCredentials, userSessions, users } from "../drizzle/schema";
import { ENV } from './_core/env';

const IDLE_TIMEOUT_MS = 240_000;
const CONNECTION_LOST_CODES = new Set(["PROTOCOL_CONNECTION_LOST", "ECONNRESET", "EPIPE"]);

function isConnectionLost(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && CONNECTION_LOST_CODES.has(code);
}

function isReadStatement(query: unknown): boolean {
  const sql = typeof query === "string" ? query : (query as { sql?: unknown } | null)?.sql;
  return typeof sql === "string" && /^\s*(select|show)\b/i.test(sql);
}

function createDb(uri: string) {
  const pool = mysql.createPool({ uri, connectionLimit: 10, maxIdle: 5, idleTimeout: IDLE_TIMEOUT_MS });
  for (const method of ["query", "execute"] as const) {
    const run = pool[method].bind(pool) as (...args: unknown[]) => Promise<unknown>;
    const runWithRetry = async (...args: unknown[]) => {
      try {
        return await run(...args);
      } catch (error) {
        if (!isReadStatement(args[0]) || !isConnectionLost(error)) throw error;
        return run(...args);
      }
    };
    Object.assign(pool, { [method]: runWithRetry });
  }
  return drizzle(pool);
}

let _db: ReturnType<typeof createDb> | null = null;

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = createDb(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for OAuth upsert");
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const values: InsertUser = { openId: user.openId };
  const updateSet: Record<string, unknown> = {};
  for (const field of ["name", "email", "loginMethod"] as const) {
    const value = user[field];
    if (value !== undefined) {
      values[field] = value ?? null;
      updateSet[field] = value ?? null;
    }
  }
  if (user.lastSignedIn !== undefined) {
    values.lastSignedIn = user.lastSignedIn;
    updateSet.lastSignedIn = user.lastSignedIn;
  }
  if (user.role !== undefined) {
    values.role = user.role;
    updateSet.role = user.role;
  }
  if (user.accessStatus !== undefined) {
    values.accessStatus = user.accessStatus;
    updateSet.accessStatus = user.accessStatus;
  }
  const isOwner = user.openId === ENV.ownerOpenId || Boolean(ENV.ownerEmail && user.email?.trim().toLowerCase() === ENV.ownerEmail);
  if (isOwner) {
    values.role = "admin";
    values.accessStatus = "approved";
    updateSet.role = "admin";
    updateSet.accessStatus = "approved";
  }
  if (!values.lastSignedIn) values.lastSignedIn = new Date();
  if (Object.keys(updateSet).length === 0) updateSet.lastSignedIn = new Date();
  await db.insert(users).values(values).onDuplicateKeyUpdate({ set: updateSet });
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return rows[0];
}

export async function getUserById(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return rows[0];
}

export async function getPasswordAccountByEmail(email: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select({ user: users, passwordHash: userCredentials.passwordHash })
    .from(userCredentials).innerJoin(users, eq(userCredentials.userId, users.id))
    .where(eq(userCredentials.email, email)).limit(1);
  return rows[0];
}

export async function hasPasswordCredential(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select({ id: userCredentials.id }).from(userCredentials)
    .where(eq(userCredentials.userId, userId)).limit(1);
  return rows.length > 0;
}

export async function createPasswordAccount(input: { email: string; passwordHash: string; name: string }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const created = await tx.insert(users).values({
      openId: null,
      name: input.name,
      email: input.email,
      loginMethod: "password",
      role: "user",
      accessStatus: "pending",
      lastSignedIn: new Date(),
    }).$returningId();
    const userId = created[0]?.id;
    if (!userId) throw new Error("Could not create account");
    await tx.insert(userCredentials).values({ userId, email: input.email, passwordHash: input.passwordHash });
    return userId;
  });
}

export async function setPasswordCredential(userId: number, email: string, passwordHash: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select({ id: userCredentials.id }).from(userCredentials)
    .where(eq(userCredentials.userId, userId)).limit(1);
  if (rows[0]) {
    await db.update(userCredentials).set({ email, passwordHash, updatedAt: new Date() })
      .where(eq(userCredentials.userId, userId));
  } else {
    await db.insert(userCredentials).values({ userId, email, passwordHash });
  }
  await db.update(users).set({ email }).where(eq(users.id, userId));
}

export async function createPasswordSession(userId: number, tokenHash: string, expiresAt: Date) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.delete(userSessions).where(lt(userSessions.expiresAt, new Date()));
  await db.insert(userSessions).values({ userId, tokenHash, expiresAt });
}

export async function getUserBySessionHash(tokenHash: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select({ user: users, credentialEmail: userCredentials.email })
    .from(userSessions).innerJoin(users, eq(userSessions.userId, users.id))
    .leftJoin(userCredentials, eq(userCredentials.userId, users.id))
    .where(and(eq(userSessions.tokenHash, tokenHash), gt(userSessions.expiresAt, new Date())))
    .limit(1);
  if (!rows[0]) return undefined;
  return { ...rows[0].user, email: rows[0].credentialEmail ?? rows[0].user.email };
}

export async function deletePasswordSession(tokenHash: string) {
  const db = await getDb();
  if (!db) return;
  await db.delete(userSessions).where(eq(userSessions.tokenHash, tokenHash));
}

export async function updateUserLastSignedIn(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.update(users).set({ lastSignedIn: new Date() }).where(eq(users.id, id));
}

export async function listPendingUsers() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select({
    id: users.id,
    name: users.name,
    accountEmail: userCredentials.email,
    email: users.email,
    loginMethod: users.loginMethod,
    role: users.role,
    accessStatus: users.accessStatus,
    createdAt: users.createdAt,
  }).from(users).leftJoin(userCredentials, eq(userCredentials.userId, users.id))
    .where(eq(users.accessStatus, "pending")).orderBy(desc(users.createdAt));
  return rows.map(row => ({ ...row, email: row.accountEmail ?? row.email }));
}

export async function setUserAccessStatus(userId: number, accessStatus: "approved" | "rejected") {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const current = await db.select({ accessStatus: users.accessStatus, role: users.role })
    .from(users).where(eq(users.id, userId)).limit(1);
  if (!current[0] || current[0].role === "admin" || current[0].accessStatus !== "pending") return false;
  await db.update(users).set({ accessStatus, updatedAt: new Date() }).where(eq(users.id, userId));
  return true;
}

export async function createRun(run: Pick<ComparisonRun, "id" | "userId" | "status" | "caseName" | "busCount" | "configJson">) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.insert(comparisonRuns).values(run);
}

export async function updateRun(id: string, patch: Partial<Pick<ComparisonRun, "status" | "summaryJson" | "resultJson" | "errorMessage">>) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.update(comparisonRuns).set(patch).where(eq(comparisonRuns.id, id));
}

export async function getRun(id: string, userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select().from(comparisonRuns)
    .where(and(eq(comparisonRuns.id, id), eq(comparisonRuns.userId, userId))).limit(1);
  return rows[0];
}

export async function listRuns(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.select().from(comparisonRuns).where(eq(comparisonRuns.userId, userId))
    .orderBy(desc(comparisonRuns.createdAt)).limit(30);
}

export async function createStudyConfig(row: { id: string; userId: number; name: string; configJson: string }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.insert(studyConfigs).values(row);
}

export async function listStudyConfigs(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.select().from(studyConfigs).where(eq(studyConfigs.userId, userId)).orderBy(desc(studyConfigs.updatedAt));
}

export async function updateStudyConfig(id: string, userId: number, name: string, configJson: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db.update(studyConfigs).set({ name, configJson, updatedAt: new Date() })
    .where(and(eq(studyConfigs.id, id), eq(studyConfigs.userId, userId)));
  return result[0].affectedRows > 0;
}

export async function deleteStudyConfig(id: string, userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db.delete(studyConfigs).where(and(eq(studyConfigs.id, id), eq(studyConfigs.userId, userId)));
  return result[0].affectedRows > 0;
}

export async function interruptPendingRuns() {
  const db = await getDb();
  if (!db) return;
  await db.update(comparisonRuns).set({ status: "interrupted", errorMessage: "Worker process restarted before this run finished." })
    .where(inArray(comparisonRuns.status, ["queued", "running"]));
}

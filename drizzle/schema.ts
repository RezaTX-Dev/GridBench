import { int, mysqlEnum, mysqlTable, longtext, text, timestamp, varchar } from "drizzle-orm/mysql-core";

/** Users may sign in through Manus OAuth, GridBench password credentials, or both. */
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  /** Null for an account that has not linked a Manus identity. */
  openId: varchar("openId", { length: 64 }).unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  accessStatus: mysqlEnum("accessStatus", ["pending", "approved", "rejected"]).default("pending").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export const userCredentials = mysqlTable("user_credentials", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull().unique(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  passwordHash: varchar("passwordHash", { length: 160 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const userSessions = mysqlTable("user_sessions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  tokenHash: varchar("tokenHash", { length: 64 }).notNull().unique(),
  expiresAt: timestamp("expiresAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const comparisonRuns = mysqlTable("comparison_runs", {
  id: varchar("id", { length: 36 }).primaryKey(),
  userId: int("userId"),
  status: varchar("status", { length: 24 }).notNull(),
  caseName: varchar("caseName", { length: 128 }).notNull(),
  busCount: int("busCount").notNull(),
  configJson: longtext("configJson"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  summaryJson: text("summaryJson"),
  resultJson: longtext("resultJson"),
  errorMessage: text("errorMessage"),
});

export const studyConfigs = mysqlTable("study_configs", {
  id: varchar("id", { length: 36 }).primaryKey(),
  userId: int("userId").notNull(),
  name: varchar("name", { length: 120 }).notNull(),
  configJson: longtext("configJson").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type ComparisonRun = typeof comparisonRuns.$inferSelect;
export type StudyConfig = typeof studyConfigs.$inferSelect;

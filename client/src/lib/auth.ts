export type AuthUser = {
  id: number;
  name: string | null;
  email: string | null;
  role: "user" | "admin";
  accessStatus: "pending" | "approved" | "rejected";
  loginMethod: string | null;
  hasPassword: boolean;
};

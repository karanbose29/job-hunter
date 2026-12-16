"use client";
import { createContext, useContext, type ReactNode } from "react";

/** Role titles approved on /admin (role_title_bank), offered in the role picker after the role list. */
const MoreRolesContext = createContext<readonly string[]>([]);

export function MoreRoles({ titles, children }: { titles: readonly string[]; children: ReactNode }) {
  return <MoreRolesContext value={titles}>{children}</MoreRolesContext>;
}

export const useMoreRoles = () => useContext(MoreRolesContext);

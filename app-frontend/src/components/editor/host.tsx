"use client";

import { createContext, useContext } from "react";

/**
 * Whose office the editor arranges, and from where: from inside the office,
 * by one of its admins, or by the team from the admin panel (`staff`, through
 * the staff routes). The editor reads nothing else of the office.
 */
export interface EditorHost {
  officeId: string;
  officeName: string;
  /** How many people the office has: the desks are counted against it. */
  people: number;
  canEdit: boolean;
  staff: boolean;
  back: () => void;
}

const Host = createContext<EditorHost | null>(null);

export const EditorHostProvider = Host.Provider;

export function useEditorHost(): EditorHost {
  const host = useContext(Host);
  if (!host) throw new Error("The office editor opens inside an EditorHostProvider");
  return host;
}

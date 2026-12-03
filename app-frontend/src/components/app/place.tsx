"use client";

import { createContext, useContext } from "react";
import { useRouter } from "@/lib/i18n/navigation";
import { walkToPerson } from "@/lib/floor";

/**
 * Where you are: an office, or the public lobby. Chat, People and Settings are
 * the same screens in both, so they read what they need from here rather than
 * from an office. The lobby shows everything an office has; what only an
 * office can do asks for one instead (see `officesOnly`).
 */
export interface PlacePerson {
  id: string;
  displayName: string;
  email?: string | null;
  role?: "admin" | "member";
  joinedAt?: number;
  /** How they look, for their avatar where they aren't on the floor. */
  character?: string | null;
}

/** What an office adds, named so the lobby can say which one you reached for. */
export type OfficeFeature = "channels" | "directMessages" | "attachments" | "voice" | "invites";

export interface Place {
  kind: "office" | "lobby";
  /** The office's id, or "lobby". */
  id: string;
  name: string;
  /** Your part here. A lobby visitor is a guest, signed in or not. */
  role: "admin" | "member" | "guest";
  /** An office's members; in the lobby, whoever is on its floor right now. */
  people: PlacePerson[];
  plan?: string;
  owner?: string;
  paths: {
    floor: string;
    chat: (channel?: string) => string;
    people: string;
    settings: string;
    /** The Meetings page, in an office and in the lobby alike. */
    meetings?: string;
    /** The lobby's page about getting an office of your own. */
    yourOffice?: string;
  };
  /** In the lobby: explain that this needs an office, and offer to make one. Offices have it all. */
  officesOnly?: (feature: OfficeFeature) => void;
}

const Context = createContext<Place | null>(null);

export const PlaceProvider = Context.Provider;

/** The place, where there may be none (a page outside an office or the lobby). */
export function usePlaceIfAny(): Place | null {
  return useContext(Context);
}

export function usePlace(): Place {
  const value = useContext(Context);
  if (!value) throw new Error("usePlace outside a shell");
  return value;
}

/** "Walk to" someone from a view (Chat, People): back to the floor, which walks you over beside them. */
export function useWalkTo(): (id: string) => void {
  const { paths } = usePlace();
  const router = useRouter();
  return (id) => {
    router.push(paths.floor);
    walkToPerson(id);
  };
}

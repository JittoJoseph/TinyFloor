"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { AnimatePresence } from "motion/react";
import { boards } from "@/lib/boards";
import { CallAside, useInCall } from "./CallAside";

/** The board's code loads only once one is opened: the floor itself carries none of it. */
const BoardView = dynamic(() => import("./BoardView"), { ssr: false });

/**
 * Whichever board is open on this screen, over the floor, with the call or
 * meeting you're in beside it. Closed, it fades out before it goes.
 */
export default function BoardHost() {
  useEffect(() => {
    // A handle for looking into it while developing.
    if (process.env.NODE_ENV !== "production") (window as unknown as { __boards?: typeof boards }).__boards = boards;
  }, []);
  // The rail stays beside a board: going somewhere else from it puts the board away.
  const path = usePathname();
  const was = useRef(path);
  useEffect(() => {
    if (was.current !== path) boards.close();
    was.current = path;
  }, [path]);
  const { open } = useSyncExternalStore(boards.subscribe, boards.getSnapshot, boards.getServerSnapshot);
  // Whichever board it is, the office's from the wall or the call's own: during a call, the call is beside it.
  const inCall = useInCall();
  return <AnimatePresence>{open && <BoardView key={open} doc={open} aside={inCall ? <CallAside /> : undefined} />}</AnimatePresence>;
}

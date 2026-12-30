"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Link2, MoreHorizontal, Plus, Trash2 } from "web-shared/components/ui/icons";
import { AGENTS_MAX } from "shared-protocol/agent";
import { DOOR_CHARACTERS } from "shared-protocol/character";
import { dmChannelId } from "shared-protocol/chat";
import { api, ApiError, type Agent } from "web-shared/lib/api";
import { track } from "web-shared/lib/analytics";
import { useRouter } from "@/lib/i18n/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { officeChatPath } from "@/lib/links";
import { useChat } from "@/lib/useChat";
import { cn } from "web-shared/lib/utils";
import { useFloor, useFloorStatus } from "@/lib/floor";
import { AgentMark, CLIENT_NAMES, ClientLogo, isClientMark } from "@/lib/agentClients";
import { AgentStateLine, useAgentNow } from "@/components/agents/AgentState";
import type { ClientMark } from "@/lib/agentMarks";
import { Button } from "@/components/motion/button/base";
import { IconButton } from "@/components/ui/IconButton";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/Menu";
import { Dialog } from "@/components/ui/Dialog";
import { useOffice } from "./OfficeShell";
import { useWalkTo } from "./place";
import { MemberRow } from "./MemberRow";
import { AgentSheet } from "@/components/agents/AgentSheet";
import { AgentFigure } from "@/components/agents/AgentFigure";

/** The tools whose marks stand for the rest where there's nothing yet. */
const SHOWCASE: ClientMark[] = ["claude", "chatgpt", "cursor", "codex", "copilot", "gemini"];

/** Who stands on the intro's tile. */
const SAMPLE_LOOK = DOOR_CHARACTERS[3] ?? DOOR_CHARACTERS[0];

/**
 * The office's AI agents (shared-protocol agent.ts), under its members on
 * People. Adding one, or connecting one again, happens in a sheet (AgentSheet);
 * whoever added it, or an admin, can do that or take it out.
 */
export function Agents() {
  const { overview } = useOffice();
  // The sheet: open to add one (again: null) or to connect one that's here again.
  const [sheet, setSheet] = useState<{ again: string | null } | null>(null);
  const agents = overview.agents;

  // An API from before agents sends none: nothing to show.
  if (!agents) return null;
  const add = () => setSheet({ again: null });
  // Always in the same place, so adding the first one (the intro giving way to the list) doesn't restart it.
  return (
    <>
      <AgentSheet open={!!sheet} again={sheet?.again ?? null} onClose={() => setSheet(null)} />
      {agents.length ? <AgentList onAdd={add} onConnect={(again) => setSheet({ again })} /> : <AgentsIntro onAdd={add} />}
    </>
  );
}

/** The office's agents, as rows like its members', each with its menu for whoever may change it. */
/** What an agent's on now, under its name: the floor knows; until it's here, idle. */
function AgentLive({ id }: { id: string }) {
  const now = useAgentNow(id) ?? { state: "idle" as const, doing: null, asking: null, last: null, listening: false, ready: false };
  return <AgentStateLine now={now} />;
}

/** A row's own button, when an agent needs something from you: an answer, or connecting. */
function RowAction({ children, solid = false, onClick }: { children: string; solid?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "squircle me-1 h-[30px] shrink-0 cursor-pointer whitespace-nowrap rounded-[10px] px-3 text-[13px] font-medium transition-colors",
        solid ? "bg-foreground text-background hover:bg-foreground/90" : "bg-muted text-foreground hover:bg-foreground/[0.12]",
      )}
    >
      {children}
    </button>
  );
}

function AgentList({ onAdd, onConnect }: { onAdd: () => void; onConnect: (agent: string) => void }) {
  const t = useTranslations("office.agents");
  const tPeople = useTranslations("office.people");
  const tPanel = useTranslations("agentPanel");
  const tc = useTranslations("common");
  const router = useRouter();
  const { user } = useAuth();
  const walkTo = useWalkTo();
  const { office, overview, refresh } = useOffice();
  const floor = useFloorStatus();
  const onFloor = new Map(useFloor().map((one) => [one.id, one]));
  const { channels } = useChat();
  const agents = overview.agents ?? [];
  const [removing, setRemoving] = useState<Agent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const admin = office.role === "admin";
  const full = agents.length >= AGENTS_MAX;

  return (
    <section className="mt-10">
      <div className="mb-3 flex items-center gap-4">
        <h2 className="flex items-baseline gap-2 text-[15px] font-semibold text-foreground">
          {t("title")}
          <span className="text-[13px] font-normal tabular-nums text-muted-foreground">{agents.length}</span>
        </h2>
        {!full && (
          <button
            type="button"
            onClick={onAdd}
            className="ms-auto inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium text-foreground transition-colors hover:bg-muted"
          >
            <Plus className="size-4" />
            {t("add")}
          </button>
        )}
      </div>

      {error && <p className="mb-3 text-[13px] text-destructive">{error}</p>}

      <ul className="squircle divide-y divide-border overflow-hidden rounded-[22px] border border-border bg-background">
        {agents.map((agent) => {
          const mine = agent.owner.id === user?.id;
          const by = mine ? t("you") : agent.owner.name;
          const client = isClientMark(agent.client) && agent.client !== "mcp" ? CLIENT_NAMES[agent.client] : null;
          const here = onFloor.get(agent.id);
          const dm = user ? dmChannelId(user.id, agent.id) : null;
          // It asked you: beside you on the floor, or last thing in your conversation.
          const visit = here?.agentVisit?.to === user?.id ? here?.agentVisit : null;
          const askedIn =
            here?.agentState === "waiting" ? (visit?.ask?.channel ?? (channels.some((one) => one.id === dm && one.lastBy === agent.displayName) ? dm : null)) : null;
          const off = !!agent.usedAt && here?.agentState === "idle";
          return (
            <MemberRow
              key={agent.id}
              id={agent.id}
              name={agent.displayName}
              mark={<AgentMark client={agent.client} label={t("agent")} />}
              detail={!agent.usedAt ? t("notConnected") : client ? t("runsIn", { client, name: by }) : t("addedBy", { name: by })}
              live={agent.usedAt ? <AgentLive id={agent.id} /> : undefined}
              side={agent.usedAt ? (client ? t("runsIn", { client, name: by }) : t("addedBy", { name: by })) : undefined}
              presence={floor.get(agent.id) ?? null}
              note={here ? (here.note ?? null) : (agent.status ?? null)}
              role={t("agent")}
              joinedAt={agent.createdAt}
              isMe={false}
              dim={off}
              action={
                askedIn ? (
                  <RowAction solid onClick={() => router.push(officeChatPath(office.id, askedIn))}>
                    {t("answer")}
                  </RowAction>
                ) : off && (mine || admin) ? (
                  <RowAction onClick={() => onConnect(agent.id)}>{tPanel("connect")}</RowAction>
                ) : undefined
              }
              onMessage={() => dm && router.push(officeChatPath(office.id, dm))}
              onWalk={() => walkTo(agent.id)}
              menu={
                mine || admin ? (
                  <Menu align="end" width={208} trigger={<IconButton label={tPeople("more")} size="sm" icon={<MoreHorizontal />} bare />}>
                    <MenuItem icon={<Link2 />} onSelect={() => onConnect(agent.id)}>
                      {agent.usedAt ? t("connectAgain") : t("connect")}
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem danger icon={<Trash2 />} onSelect={() => setRemoving(agent)}>
                      {t("remove")}
                    </MenuItem>
                  </Menu>
                ) : undefined
              }
            />
          );
        })}
      </ul>

      {removing && (
        <Dialog
          open
          onClose={() => setRemoving(null)}
          title={t("removeTitle", { name: removing.displayName })}
          description={t("removeSure")}
          closeLabel={tc("close")}
          footer={
            <>
              <button
                type="button"
                onClick={() => {
                  const { id } = removing;
                  setRemoving(null);
                  track("agent_removed");
                  void api.removeAgent(office.id, id).then(
                    () => refresh(),
                    (problem) => setError(problem instanceof ApiError ? problem.message : tPeople("wrong")),
                  );
                }}
                className="me-auto inline-flex h-10 cursor-pointer items-center rounded-full px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:text-destructive"
              >
                {t("remove")}
              </button>
              <Button size="sm" className="h-10 px-5" onClick={() => setRemoving(null)}>
                {tc("cancel")}
              </Button>
            </>
          }
        />
      )}
    </section>
  );
}

/**
 * Before there are any: what an agent is here, shown rather than told. An
 * agent on its blue tile with its tool's mark on its name and what it's doing
 * over it, beside the tools it can come from and the one button.
 */
function AgentsIntro({ onAdd }: { onAdd: () => void }) {
  const t = useTranslations("office.agents");
  return (
    <section className="mt-10">
      <h2 className="mb-3 text-[15px] font-semibold text-foreground">{t("title")}</h2>
      <div className="squircle flex flex-col overflow-hidden rounded-[22px] border border-border bg-background sm:flex-row">
        <div aria-hidden className="door-scene relative h-[160px] shrink-0 sm:h-auto sm:min-h-[168px] sm:w-[248px]">
          <AgentFigure
            className="bottom-[22px]"
            character={SAMPLE_LOOK}
            width={48}
            lead={<ClientLogo client="claudeCode" />}
            name={t("sampleName")}
          />
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-center p-5 sm:px-6">
          <h3 className="text-[15px]/[20px] font-semibold text-foreground">{t("emptyTitle")}</h3>
          <p className="mt-1 text-pretty text-[13px]/[20px] text-muted-foreground">{t("emptyBody")}</p>
          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
            <Button size="sm" className="h-9 px-4" onClick={onAdd}>
              <Plus className="size-4" />
              {t("add")}
            </Button>
            <span className="flex items-center gap-3 text-muted-foreground" aria-hidden>
              {SHOWCASE.map((client) => (
                <ClientLogo key={client} client={client} className="size-4" />
              ))}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

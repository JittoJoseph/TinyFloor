"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Link2, MoreHorizontal, Plus, Trash2 } from "web-shared/components/ui/icons";
import { PixelAvatar } from "web-shared/components/PixelAvatar";
import { AGENTS_MAX } from "shared-protocol/agent";
import { DOOR_CHARACTERS } from "shared-protocol/character";
import { dmChannelId } from "shared-protocol/chat";
import { api, ApiError, type Agent } from "web-shared/lib/api";
import { track } from "web-shared/lib/analytics";
import { useRouter } from "@/lib/i18n/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { officeChatPath } from "@/lib/links";
import { useFloor, useFloorStatus } from "@/lib/floor";
import { AgentMark, CLIENT_NAMES, ClientLogo, isClientMark } from "@/lib/agentClients";
import type { ClientMark } from "@/lib/agentMarks";
import { Button } from "@/components/motion/button/base";
import { IconButton } from "@/components/ui/IconButton";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/Menu";
import { Dialog } from "@/components/ui/Dialog";
import { useOffice } from "./OfficeShell";
import { useWalkTo } from "./place";
import { MemberRow } from "./MemberRow";
import { AgentSheet } from "@/components/agents/AgentSheet";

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
function AgentList({ onAdd, onConnect }: { onAdd: () => void; onConnect: (agent: string) => void }) {
  const t = useTranslations("office.agents");
  const tPeople = useTranslations("office.people");
  const tc = useTranslations("common");
  const router = useRouter();
  const { user } = useAuth();
  const walkTo = useWalkTo();
  const { office, overview, refresh } = useOffice();
  const floor = useFloorStatus();
  const liveNotes = new Map(useFloor().map((one) => [one.id, one.note ?? null]));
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
          return (
            <MemberRow
              key={agent.id}
              id={agent.id}
              name={agent.displayName}
              mark={<AgentMark client={agent.client} label={t("agent")} />}
              detail={!agent.usedAt ? t("notConnected") : client ? t("runsIn", { client, name: by }) : t("addedBy", { name: by })}
              presence={floor.get(agent.id) ?? null}
              note={liveNotes.has(agent.id) ? liveNotes.get(agent.id) : (agent.status ?? null)}
              role={t("agent")}
              joinedAt={agent.createdAt}
              isMe={false}
              onMessage={() => user && router.push(officeChatPath(office.id, dmChannelId(user.id, agent.id)))}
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
          <span className="absolute inset-x-0 top-5 flex flex-col items-center gap-2">
            <span className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full bg-black/45 px-3 text-[12.5px] font-medium text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)]">
              {t("sampleName")}
              <ClientLogo client="claudeCode" className="size-3.5" />
            </span>
            <span className="inline-flex h-6 items-center whitespace-nowrap rounded-full bg-white/[0.12] px-2.5 text-[12px] font-medium text-white/85 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)]">
              {t("sampleStatus")}
            </span>
          </span>
          <span className="absolute bottom-3 left-1/2 h-2.5 w-11 -translate-x-1/2 rounded-[100%] bg-[#04104a]/35 blur-[3px]" />
          <span className="absolute bottom-[17px] left-1/2">
            <PixelAvatar character={SAMPLE_LOOK} width={48} direction="down" style={{ left: 0, top: 0 }} />
          </span>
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

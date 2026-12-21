"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Copy, KeyRound, MoreHorizontal, Plus, Trash2 } from "web-shared/components/ui/icons";
import { AGENTS_MAX } from "shared-protocol/agent";
import { dmChannelId } from "shared-protocol/chat";
import { api, API_URL, ApiError, type Agent } from "web-shared/lib/api";
import { track } from "web-shared/lib/analytics";
import { useRouter } from "@/lib/i18n/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { officeChatPath } from "@/lib/links";
import { copyText } from "@/lib/share";
import { useFloor, useFloorStatus } from "@/lib/floor";
import { AgentGlyph } from "@/lib/noteIcons";
import { Button } from "@/components/motion/button/base";
import { IconButton } from "@/components/ui/IconButton";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/Menu";
import { Dialog } from "@/components/ui/Dialog";
import { useOffice } from "./OfficeShell";
import { useWalkTo } from "./place";
import { MemberRow } from "./MemberRow";

/** Where agents connect: the API's own address, without its version. */
const MCP_URL = `${API_URL.replace(/\/v1\/?$/, "")}/mcp`;

/** What to paste into a terminal to give Claude Code this agent. */
const connectCommand = (key: string) => `claude mcp add --transport http tinyfloor ${MCP_URL} --header "Authorization: Bearer ${key}"`;

/**
 * The office's AI agents (shared-protocol agent.ts), under its members on
 * People. Anyone can add one; it connects with a key shown once, and whoever
 * added it, or an admin, can give it a new key or take it out.
 */
export function Agents() {
  const t = useTranslations("office.agents");
  const tPeople = useTranslations("office.people");
  const tc = useTranslations("common");
  const router = useRouter();
  const { user } = useAuth();
  const walkTo = useWalkTo();
  const { office, overview, refresh } = useOffice();
  const floor = useFloorStatus();
  const liveNotes = new Map(useFloor().map((one) => [one.id, one.note ?? null]));
  const agents = overview.agents;
  const [adding, setAdding] = useState(false);
  // A key just made, shown this once with how to connect: for a new agent, or a new key for one.
  const [made, setMade] = useState<{ name: string; key: string } | null>(null);
  const [removing, setRemoving] = useState<Agent | null>(null);
  const [error, setError] = useState<string | null>(null);

  // An API from before agents sends none: nothing to show.
  if (!agents) return null;
  const admin = office.role === "admin";
  const full = agents.length >= AGENTS_MAX;

  const newKey = async (agent: Agent) => {
    setError(null);
    try {
      const { key } = await api.newAgentKey(office.id, agent.id);
      track("agent_key_made");
      setMade({ name: agent.displayName, key });
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.message : tPeople("wrong"));
    }
  };

  return (
    <section className="mt-10">
      <div className="mb-3 flex items-center gap-4">
        <h2 className="flex items-baseline gap-2 text-[15px] font-semibold text-foreground">
          {t("title")}
          {agents.length > 0 && <span className="text-[13px] font-normal tabular-nums text-muted-foreground">{agents.length}</span>}
        </h2>
        {!full && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="ms-auto inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium text-foreground transition-colors hover:bg-muted"
          >
            <Plus className="size-4" />
            {t("add")}
          </button>
        )}
      </div>

      {error && <p className="mb-3 text-[13px] text-destructive">{error}</p>}

      {agents.length ? (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-background">
          {agents.map((agent) => {
            const mine = agent.owner.id === user?.id;
            return (
              <MemberRow
                key={agent.id}
                id={agent.id}
                name={agent.displayName}
                mark={<AgentGlyph label={t("agent")} />}
                detail={agent.usedAt ? t("addedBy", { name: mine ? t("you") : agent.owner.name }) : t("notConnected")}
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
                      <MenuItem icon={<KeyRound />} onSelect={() => newKey(agent)}>
                        {t("newKey")}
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
      ) : (
        <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-[13px] leading-5 text-muted-foreground">{t("none")}</p>
      )}

      {adding && (
        <AddAgent
          onClose={() => setAdding(false)}
          onMade={(name, key) => {
            setAdding(false);
            setMade({ name, key });
            void refresh().catch(() => {});
          }}
        />
      )}

      {made && <Connect name={made.name} secret={made.key} onClose={() => setMade(null)} />}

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

/** Naming a new agent. */
function AddAgent({ onClose, onMade }: { onClose: () => void; onMade: (name: string, key: string) => void }) {
  const t = useTranslations("office.agents");
  const tPeople = useTranslations("office.people");
  const tc = useTranslations("common");
  const { office } = useOffice();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { agent, key } = await api.addAgent(office.id, { name: name.trim() });
      track("agent_added");
      onMade(agent.displayName, key);
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.message : tPeople("wrong"));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("addTitle")}
      description={t("addNote")}
      closeLabel={tc("close")}
      footer={
        <>
          <Button size="sm" variant="ghost" className="me-auto h-10 px-4" onClick={onClose}>
            {tc("cancel")}
          </Button>
          <Button size="sm" className="h-10 px-5" disabled={!name.trim() || busy} onClick={() => void add()}>
            {t("addIt")}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <label className="block text-[13px] font-medium text-foreground">
          {t("name")}
          <input
            value={name}
            maxLength={64}
            autoFocus
            autoComplete="off"
            placeholder={t("namePlaceholder")}
            onChange={(event) => setName(event.target.value)}
            className="mt-1.5 h-10 w-full rounded-xl border border-border bg-card px-3.5 text-[16px] text-foreground outline-none transition-colors placeholder:text-faint focus:border-foreground/35 sm:text-[14px]"
          />
        </label>
        {error && <p className="mt-2 text-[13px] text-destructive">{error}</p>}
      </form>
    </Dialog>
  );
}

/** How to connect, with the key in it: shown once, since only its hash is kept. */
function Connect({ name, secret, onClose }: { name: string; secret: string; onClose: () => void }) {
  const t = useTranslations("office.agents");
  const tc = useTranslations("common");
  const [copied, setCopied] = useState<"command" | "key" | null>(null);
  const command = connectCommand(secret);
  const copy = async (what: "command" | "key") => {
    if (await copyText(what === "command" ? command : secret)) setCopied(what);
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("connectTitle", { name })}
      description={t("connectNote")}
      closeLabel={tc("close")}
      className="max-w-[34rem]"
      footer={
        <Button size="sm" className="ms-auto h-10 px-5" onClick={onClose}>
          {t("done")}
        </Button>
      }
    >
      <div className="squircle relative rounded-[14px] bg-muted px-3.5 py-3 pe-12">
        <code data-ph-mask className="block break-all font-mono text-[12px] leading-5 text-foreground">
          {command}
        </code>
        <div className="absolute end-2 top-2">
          <IconButton
            label={copied === "command" ? t("copied") : t("copy")}
            size="sm"
            icon={copied === "command" ? <Check /> : <Copy />}
            onClick={() => void copy("command")}
          />
        </div>
      </div>
      <p className="mt-3 text-[12.5px] leading-5 text-muted-foreground">
        {t("otherClients", { url: MCP_URL })}{" "}
        <button type="button" onClick={() => void copy("key")} className="cursor-pointer font-medium text-foreground underline-offset-2 hover:underline">
          {copied === "key" ? t("copied") : t("copyKey")}
        </button>
      </p>
      <p className="mt-2 text-[12.5px] leading-5 text-muted-foreground">{t("onceOnly")}</p>
    </Dialog>
  );
}

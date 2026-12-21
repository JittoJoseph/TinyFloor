"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft, ArrowUpRight, Check, Link2, LoaderCircle, X } from "web-shared/components/ui/icons";
import { Shuffle } from "@/components/entry/NameField";
import { DOOR_CHARACTERS } from "shared-protocol/character";
import { dmChannelId } from "shared-protocol/chat";
import { api, API_URL, ApiError, type Agent } from "web-shared/lib/api";
import { track } from "web-shared/lib/analytics";
import { cn } from "web-shared/lib/utils";
import { useRouter } from "@/lib/i18n/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { officeChatPath } from "@/lib/links";
import { copyText } from "@/lib/share";
import { AgentMark, CLIENT_NAMES, ClientLogo, isClientMark } from "@/lib/agentClients";
import { AgentFigure } from "./AgentFigure";
import type { ClientMark } from "@/lib/agentMarks";
import { Modal } from "@/components/ui/Modal";
import { ActionButton } from "@/components/ui/Action";
import { inputClass } from "@/components/entry/EntryShell";
import { QuietChoice, StepError } from "@/components/entry/DoorSteps";
import { useOffice } from "@/components/app/OfficeShell";

/** Where agents connect: the API's own address, without its version. */
const MCP_URL = `${API_URL.replace(/\/v1\/?$/, "")}/mcp`;

/** The tools there are steps for, in the order they're offered; "mcp" is any other. */
const TOOLS: ClientMark[] = ["claude", "claudeCode", "chatgpt", "codex", "cursor", "copilot", "gemini", "mcp"];

/** Apps that sign in to TinyFloor themselves: no name to give and no key to copy, the agent is made when they allow it. */
const SIGN_IN: ClientMark[] = ["claude", "chatgpt"];
const signsIn = (tool: ClientMark | null) => !!tool && SIGN_IN.includes(tool);

/** How long the connect step keeps watching for the agent's first call. */
const WATCH_MS = 15 * 60_000;

const buttonClass = "squircle h-12 rounded-[17px] text-[15px]";

/** A name for the server in a tool's settings, one per agent so several can live side by side. */
const serverName = (agent: string) => {
  const slug = agent
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return slug ? `tinyfloor-${slug}` : "tinyfloor";
};

const anyLook = (not?: string) => {
  const looks = DOOR_CHARACTERS.filter((one) => one !== not);
  return looks[Math.floor(Math.random() * looks.length)];
};

/** An address just made, and when, so a call from before it doesn't count as connecting. */
interface Address {
  key: string;
  at: number;
}
const addressNow = (key: string): Address => ({ key, at: Date.now() });
const rightNow = () => Date.now();

type Step = "tool" | "name" | "again" | "connect" | "schedule";

/**
 * Bringing an AI agent into the office, or connecting one that's here again
 * (`again`: its id), in a sheet over People. The agent stands on a small blue
 * stage at the top the whole way, its tool's mark on its name; under it, one
 * short step at a time: where it runs, its name, then the one thing to do in
 * that tool. The stage shows when it has connected.
 */
/**
 * Adding an agent, or with `again` one already here: connecting it again, or
 * (`start` "keep") straight to keeping it working, from its chat.
 */
export function AgentSheet({
  open,
  again,
  start,
  onClose,
}: {
  open: boolean;
  again: string | null;
  start?: "keep";
  onClose: () => void;
}) {
  const t = useTranslations("office.agents.sheet");
  const tc = useTranslations("common");
  return (
    <Modal open={open} onClose={onClose} label={t("label")} closeLabel={tc("close")} closeButton={false} className="squircle rounded-t-[34px] sm:max-w-[28rem] sm:rounded-[34px]">
      <AgentFlow again={again} keep={start === "keep"} onClose={onClose} />
    </Modal>
  );
}

function AgentFlow({ again, keep, onClose }: { again: string | null; keep: boolean; onClose: () => void }) {
  const t = useTranslations("office.agents.sheet");
  const tc = useTranslations("common");
  const tPeople = useTranslations("office.people");
  const router = useRouter();
  const { user } = useAuth();
  const { office, overview, refresh } = useOffice();
  // Read once: the agent being connected again, as it was when the sheet opened.
  const [existing] = useState(() => (again ? (overview.agents?.find((one) => one.id === again) ?? null) : null));

  // Opened to keep it working: that step alone, nothing behind it.
  const [only] = useState(() => keep && !!existing);
  const [step, setStep] = useState<Step>(only ? "schedule" : existing ? "again" : "tool");
  const [backwards, setBackwards] = useState(false);
  const [tool, setTool] = useState<ClientMark | null>(isClientMark(existing?.client) ? existing.client : null);
  const [name, setName] = useState("");
  const [look, setLook] = useState(() => anyLook());
  const [rolls, setRolls] = useState(0);
  const [agent, setAgent] = useState<Agent | null>(existing);
  const [address, setAddress] = useState<Address | null>(null);
  // Signing in from the app instead: since when, so an earlier connection doesn't count.
  const [signInAt, setSignInAt] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  const go = (next: Step, back = false) => {
    setBackwards(back);
    setError(null);
    setStep(next);
  };

  // Watching for its first call, until it comes or a while has passed. Signing in, the
  // agent is theirs that connected since (the one being connected again, if it is that).
  const signedIn =
    signInAt !== null && !address
      ? overview.agents?.find(
          (one) => one.owner.id === user?.id && one.signIn && (one.usedAt ?? 0) >= signInAt - 1000 && (!existing || one.id === existing.id),
        )
      : undefined;
  const live = signedIn ?? (agent ? overview.agents?.find((one) => one.id === agent.id) : undefined);
  const watchFrom = address?.at ?? signInAt;
  const connected = address ? !!live?.usedAt && live.usedAt >= address.at - 1000 : !!signedIn;
  const from = connected && isClientMark(live?.client) && live.client !== "mcp" ? live.client : null;
  const told = useRef(false);
  useEffect(() => {
    if (watchFrom === null) return;
    if (connected) {
      if (!told.current) track("agent_connected", { client: from, signIn: !address });
      told.current = true;
      return;
    }
    const until = watchFrom + WATCH_MS;
    const timer = window.setInterval(() => {
      if (Date.now() > until) window.clearInterval(timer);
      else void refresh().catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [watchFrom, address, connected, refresh, from]);

  // Into the steps for an app that signs in: nothing to make here first.
  const signInWith = (one: ClientMark) => {
    setSignInAt(rightNow());
    track("agent_sign_in_steps", { client: one });
    go("connect");
  };

  const fail = (problem: unknown) => {
    setError(problem instanceof ApiError ? problem.message : tPeople("wrong"));
    setBusy(false);
  };

  const add = async () => {
    const typed = name.trim();
    if (!typed) return field.current?.focus();
    if (busy || !tool) return;
    setBusy(true);
    setError(null);
    try {
      const made = await api.addAgent(office.id, { name: typed, character: look, client: tool });
      track("agent_added", { client: tool });
      setAgent(made.agent);
      setAddress(addressNow(made.key));
      setBusy(false);
      go("connect");
      void refresh().catch(() => {});
    } catch (problem) {
      fail(problem);
    }
  };

  const newAddress = async () => {
    if (!agent || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { key } = await api.newAgentKey(office.id, agent.id);
      track("agent_key_made", { client: tool });
      setAddress(addressNow(key));
      setBusy(false);
      go(tool ? "connect" : "tool");
    } catch (problem) {
      fail(problem);
    }
  };

  // A step back inside the sheet: from naming to the tools, or from the tools back to connecting.
  const back =
    step === "name"
      ? () => go("tool", true)
      : only && step === "schedule"
        ? null
        : step === "schedule" || (step === "tool" && (address || signInAt !== null))
        ? () => go("connect", true)
        : null;

  const shown = live ?? agent;
  const shownName = shown?.displayName ?? name.trim();
  const shownTool = from ?? tool;
  const status = watchFrom !== null ? (connected ? "connected" : "waiting") : null;

  let title: string | null = null;
  let line: string | null = null;
  let body: ReactNode = null;

  if (step === "tool") {
    title = t("toolTitle");
    body = (
      <div className="grid grid-cols-4 gap-2">
        {TOOLS.map((one) => (
          <button
            key={one}
            type="button"
            onClick={() => {
              setTool(one);
              track("agent_tool_picked", { client: one });
              if (signsIn(one)) {
                setAddress(null);
                signInWith(one);
              } else go(address ? "connect" : "name");
            }}
            className={cn(
              "squircle flex aspect-square min-w-0 cursor-pointer flex-col items-center justify-center gap-2.5 rounded-[20px] border px-1.5 pt-1 text-center outline-none transition-[background-color,border-color] hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/60",
              tool === one ? "border-foreground/50 bg-foreground/[0.03]" : "border-border",
            )}
          >
            {one === "mcp" ? <Link2 className="size-6 text-muted-foreground" /> : <ClientLogo client={one} className="size-6" />}
            <span className="line-clamp-2 min-h-7 w-full text-[12px] font-medium leading-[14px] text-foreground sm:min-h-0 sm:text-[12.5px] sm:leading-4">{one === "mcp" ? t("other") : CLIENT_NAMES[one]}</span>
          </button>
        ))}
      </div>
    );
  } else if (step === "name") {
    title = t("nameTitle");
    body = (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        <input
          ref={field}
          value={name}
          maxLength={64}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          aria-label={t("nameLabel")}
          placeholder={t("namePlaceholder")}
          onChange={(event) => setName(event.target.value)}
          className={cn(inputClass, "font-medium placeholder:font-normal")}
        />
        {error && <StepError>{error}</StepError>}
        <ActionButton type="submit" busy={busy} className={`mt-3 w-full ${buttonClass}`} shine={!!name.trim()}>
          {t("add")}
        </ActionButton>
      </form>
    );
  } else if (step === "again") {
    if (!existing) {
      title = t("gone");
    } else {
      title = t("againTitle", { name: existing.displayName });
      line = existing.usedAt && !signsIn(tool) ? t("againBody") : null;
      body = (
        <>
          {error && <StepError>{error}</StepError>}
          <ActionButton
            busy={busy}
            className={`w-full ${buttonClass}`}
            onClick={() => (signsIn(tool) ? signInWith(tool!) : void newAddress())}
            shine
          >
            {signsIn(tool) ? t("connectIn", { app: CLIENT_NAMES[tool!] }) : existing.usedAt ? t("againIt") : t("firstIt")}
          </ActionButton>
        </>
      );
    }
  } else if (step === "schedule" && shown) {
    title = t("scheduleTitle");
    body = <ScheduleSteps every={shownTool === "claudeCode" ? "loop" : shownTool === "claude" ? "schedule" : null} />;
  } else if (tool && ((agent && address) || signInAt !== null)) {
    if (connected && shown) {
      title = t("inTitle", { name: shown.displayName });
      line = t("inBody");
      body = (
        <>
          <ActionButton
            className={`w-full ${buttonClass}`}
            shine
            onClick={() => {
              onClose();
              if (user) router.push(officeChatPath(office.id, dmChannelId(user.id, shown.id)));
            }}
          >
            {t("message", { name: shown.displayName })}
          </ActionButton>
          <div className="-mb-2 mt-2 flex items-center justify-center">
            <QuietChoice onClick={() => go("schedule")}>{t("scheduleTitle")}</QuietChoice>
            <span aria-hidden className="size-[3px] rounded-full bg-faint" />
            <QuietChoice onClick={onClose}>{t("done")}</QuietChoice>
          </div>
        </>
      );
    } else {
      title = tool === "mcp" ? t("connectOther") : t("connectIn", { app: tool === "copilot" ? "VS Code" : CLIENT_NAMES[tool] });
      body = (
        <ConnectSteps
          tool={tool}
          url={address ? `${MCP_URL}/${address.key}` : MCP_URL}
          server={serverName(shown?.displayName ?? "")}
          onOtherTool={() => go("tool", true)}
        />
      );
    }
  }

  return (
    // Clipped sideways, so a step sliding in never shows a scrollbar.
    <div className="overflow-x-clip p-2">
      <div className="door-scene squircle relative h-[184px] overflow-hidden rounded-[26px]">
        <div className="absolute inset-x-3 top-3 flex items-center justify-between">
          {back ? (
            <StageButton label={tc("back")} onClick={back}>
              <ArrowLeft className="size-4 rtl:rotate-180" />
            </StageButton>
          ) : (
            <span />
          )}
          <StageButton label={tc("close")} onClick={onClose}>
            <X className="size-4" strokeWidth={2.2} />
          </StageButton>
        </div>

        {status && (
          <span role="status" className="sr-only">
            {t(status)}
          </span>
        )}
        <AgentFigure
          className="top-[91%]"
          character={shown?.character ?? look}
          pop={shown?.character ?? look}
          width={56}
          faint={status === "waiting"}
          lead={
            status === "waiting" ? (
              <LoaderCircle className="animate-spin text-white/70" />
            ) : shownTool ? (
              <AgentMark client={shownTool} label="" className="text-white" />
            ) : null
          }
          name={<span className={cn(!shownName && "text-white/55")}>{shownName || t("newAgent")}</span>}
        />

        {step === "name" && (
          <div className="absolute bottom-3 end-3">
            <StageButton
              label={t("anotherLook")}
              onClick={() => {
                setLook(anyLook(look));
                setRolls(rolls + 1);
              }}
            >
              <Shuffle key={rolls} className={cn("size-4", rolls > 0 && "shuffle-draw")} />
            </StageButton>
          </div>
        )}
      </div>

      <div key={step} className="entry-step px-4 pb-4 pt-6" data-back={backwards}>
        {title && (
          <div className={cn("text-center", line ? "mb-6" : "mb-5")}>
            <h2 className="text-balance text-[19px]/[24px] font-semibold tracking-[-0.02em] text-foreground">{title}</h2>
            {line && <p className="mt-1.5 text-[14px]/[20px] text-muted-foreground">{line}</p>}
          </div>
        )}
        {body}
      </div>
    </div>
  );
}

/** A small round button on the blue stage: back, close, another look. */
function StageButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="squircle flex size-8 cursor-pointer items-center justify-center rounded-[11px] bg-white/[0.12] text-white/85 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)] outline-none transition-[background-color,transform] hover:bg-white/[0.2] hover:text-white focus-visible:ring-2 focus-visible:ring-white/70 active:scale-95"
    >
      {children}
    </button>
  );
}

/** What to press in the tool, in order: a row of keys per step. */
function Paths({ rows }: { rows: string[][] }) {
  return (
    <ol className="mb-5 space-y-3">
      {rows.map((parts, index) => (
        <li key={index} className="flex items-start gap-3">
          <span className="squircle mt-1.5 flex size-5 shrink-0 items-center justify-center rounded-[7px] bg-foreground/[0.07] text-[11px] font-semibold tabular-nums text-muted-foreground">
            {index + 1}
          </span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-2">
            {parts.map((part, at) => (
              // Each arrow stays with the key after it, so a row that wraps never ends on one.
              <span key={at} className="inline-flex items-center gap-1.5">
                {at > 0 && <span className="text-[13px] text-faint rtl:rotate-180">›</span>}
                <span className="squircle inline-flex h-8 items-center whitespace-nowrap rounded-[10px] border border-border bg-foreground/[0.02] px-2.5 text-[13px] font-medium text-foreground">
                  {part}
                </span>
              </span>
            ))}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Text that will be copied: the address or a command, shown so it can be checked. */
function Shown({ text, label }: { text: string; label?: string }) {
  return (
    <div className="mb-5">
      {label && <p className="mb-2 text-[13px] font-medium text-muted-foreground">{label}</p>}
      <code
        data-ph-mask
        className="squircle block whitespace-pre-wrap [overflow-wrap:anywhere] rounded-[17px] border border-border bg-foreground/[0.03] px-4 py-3 font-mono text-[12px] leading-[18px] text-foreground"
      >
        {text}
      </code>
    </div>
  );
}

/** Words to paste somewhere, read as words: no code font, no breaking inside them. */
function Quoted({ text }: { text: string }) {
  return (
    <p className="squircle mb-5 rounded-[17px] border border-border bg-foreground/[0.03] px-4 py-3 text-pretty text-[14px] leading-[21px] text-foreground">
      {text}
    </p>
  );
}

/**
 * Keeping a connected agent working, two ways. Right away: words for its
 * conversation that keep it waiting for messages, so what's written reaches
 * it at once while that runs. On a schedule: in Claude a scheduled task, in
 * Claude Code (`loop`) its own /loop every ten minutes, checking in each time.
 */
function ScheduleSteps({ every }: { every: "loop" | "schedule" | null }) {
  const t = useTranslations("office.agents.sheet");
  const loop = every === "loop";
  const [how, setHow] = useState<"now" | "every">("now");
  const [copied, setCopied] = useState<string | null>(null);
  const recipe = how === "now" ? t("listenRecipe") : loop ? `/loop 10m ${t("recipe")}` : t("recipe");
  return (
    <>
      {every && (
      <div role="tablist" className="mb-4 grid grid-cols-2 rounded-full bg-muted p-1">
        {(["now", "every"] as const).map((one) => (
          <button
            key={one}
            type="button"
            role="tab"
            aria-selected={how === one}
            onClick={() => setHow(one)}
            className={cn(
              "h-9 cursor-pointer rounded-full text-[13px] font-medium transition-colors",
              how === one ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {one === "now" ? t("listenNow") : loop ? t("listenLoop") : t("listenSchedule")}
          </button>
        ))}
      </div>
      )}
      <p className="mb-3 text-pretty text-[13px] leading-[19px] text-muted-foreground">
        {how === "now" ? t("listenNowNote") : loop ? t("listenLoopNote") : t("listenScheduleNote")}
      </p>
      {how === "every" && !loop ? (
        <>
          <Paths rows={[t("scheduled1").split("|"), t("scheduled2").split("|")]} />
          <Quoted text={recipe} />
        </>
      ) : loop && how === "every" ? (
        <Shown text={recipe} />
      ) : (
        <Quoted text={recipe} />
      )}
      <ActionButton
        className={`w-full ${buttonClass}`}
        icon={copied === how ? <Check /> : null}
        shine={copied !== how}
        onClick={() =>
          void copyText(recipe).then((done) => {
            if (!done) return;
            setCopied(how);
            track("agent_schedule_copied", { client: every ?? "other", how });
          })
        }
      >
        {copied === how ? t("copied") : loop && how === "every" ? t("copyCommand") : t("copyTask")}
      </ActionButton>
      {how === "every" && !loop && (
        <div className="-mb-2 mt-2 flex justify-center">
          <a
            href="https://claude.ai/scheduled-task"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-9 items-center gap-1 rounded-full px-3 text-[13px] text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
          >
            {t("open", { app: "Claude" })}
            <ArrowUpRight className="size-3.5" />
          </a>
        </div>
      )}
    </>
  );
}

/** How to connect from one tool: what to press there, if anything, and the one big button. */
function ConnectSteps({ tool, url, server, onOtherTool }: { tool: ClientMark; url: string; server: string; onOtherTool: () => void }) {
  const t = useTranslations("office.agents.sheet");
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (what: string, text: string) =>
    void copyText(text).then((done) => {
      if (!done) return;
      setCopied(what);
      track("agent_connect_copied", { client: tool, what });
    });
  const path = (key: "claude1" | "claude2" | "chatgpt1" | "chatgpt2") => t(key).split("|");
  const app = tool === "copilot" ? "VS Code" : CLIENT_NAMES[tool];

  const copyButton = (what: "address" | "command", text: string) => (
    <ActionButton className={`w-full ${buttonClass}`} icon={copied === what ? <Check /> : null} onClick={() => copy(what, text)} shine={copied !== what}>
      {copied === what ? t("copied") : what === "address" ? t("copyAddress") : t("copyCommand")}
    </ActionButton>
  );
  const install = (href: string) => (
    <a
      href={href}
      onClick={() => track("agent_connect_install", { client: tool })}
      className={cn("flex w-full items-center justify-center gap-2 bg-foreground font-medium text-background transition-opacity hover:opacity-90", buttonClass)}
    >
      {t("addTo", { app })}
      <ArrowUpRight className="size-4" />
    </a>
  );
  const outLink = (href: string) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-9 items-center gap-1 rounded-full px-3 text-[13px] text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
    >
      {t("open", { app })}
      <ArrowUpRight className="size-3.5" />
    </a>
  );
  const quietCopy = <QuietChoice onClick={() => copy("address", url)}>{copied === "address" ? t("copied") : t("copyAddress")}</QuietChoice>;

  let content: ReactNode = null;
  let action: ReactNode;
  let secondary: ReactNode = null;
  switch (tool) {
    case "claude":
      content = <Paths rows={[path("claude1"), path("claude2")]} />;
      action = copyButton("address", url);
      secondary = outLink("https://claude.ai/customize/connectors");
      break;
    case "chatgpt":
      content = <Paths rows={[path("chatgpt1"), path("chatgpt2")]} />;
      action = copyButton("address", url);
      secondary = outLink("https://chatgpt.com/plugins");
      break;
    case "cursor":
      action = install(
        `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(server)}&config=${encodeURIComponent(btoa(JSON.stringify({ url })))}`,
      );
      secondary = quietCopy;
      break;
    case "copilot":
      action = install(`vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: server, type: "http", url }))}`);
      secondary = quietCopy;
      break;
    case "mcp":
      content = <Shown text={url} />;
      action = copyButton("address", url);
      break;
    default: {
      const command =
        tool === "claudeCode"
          ? `claude mcp add --transport http ${server} ${url}`
          : tool === "codex"
            ? `codex mcp add ${server} --url ${url}`
            : `gemini mcp add --scope user --transport http ${server} ${url}`;
      content = <Shown text={command} label={t(tool === "claudeCode" ? "runInProject" : "runInTerminal")} />;
      action = copyButton("command", command);
    }
  }

  return (
    <>
      {content}
      {action}
      <div className="-mb-2 mt-2 flex items-center justify-center">
        {secondary}
        {secondary && <span aria-hidden className="size-[3px] rounded-full bg-faint" />}
        <QuietChoice onClick={onOtherTool}>{t("otherTool")}</QuietChoice>
      </div>
    </>
  );
}

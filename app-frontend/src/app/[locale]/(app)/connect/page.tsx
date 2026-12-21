"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Check, Link2, Plus } from "web-shared/components/ui/icons";
import { Logo } from "web-shared/components/app/Logo";
import { useRouter } from "@/lib/i18n/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { api, ApiError, type Agent, type OfficeSummary } from "web-shared/lib/api";
import { track } from "web-shared/lib/analytics";
import { cn } from "web-shared/lib/utils";
import { Link } from "@/lib/i18n/navigation";
import { useSitePage } from "@/lib/links";
import { EntryHeader, doorButtonClass, inputClass } from "@/components/entry/EntryShell";
import { QuietChoice } from "@/components/entry/DoorSteps";
import { ActionButton } from "@/components/ui/Action";
import { ErrorNote } from "@/components/entry/ErrorNote";
import { Avatar } from "@/components/character/Avatar";
import { ClientLogo, isClientMark } from "@/lib/agentClients";

interface App {
  name: string;
  client: string | null;
}

/** Making a new agent rather than connecting one of theirs. */
const NEW = "new";

const rowClass = (on: boolean) =>
  cn(
    "squircle flex h-12 w-full cursor-pointer items-center gap-3 rounded-[16px] border px-3.5 text-start text-[14.5px] font-medium text-foreground outline-none transition-[background-color,border-color] hover:bg-foreground/[0.03] focus-visible:ring-2 focus-visible:ring-ring/60",
    on ? "border-foreground/50 bg-foreground/[0.03]" : "border-border",
  );

/** A first name and the app, "Priya's Claude", or with a number after it when they have one by that name. */
function freshName(first: string, app: string, taken: Agent[]): string {
  const base = `${first}'s ${app}`;
  const names = new Set(taken.map((one) => one.displayName));
  if (!names.has(base)) return base;
  let n = 2;
  while (names.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/**
 * The page around it: not a door with its blue half, but one card in the
 * middle of a quiet page, as signing in to an app elsewhere asks, with the
 * logo over it and who's signed in under it.
 */
function Frame({ children, below }: { children: React.ReactNode; below?: React.ReactNode }) {
  const home = useSitePage();
  return (
    <div className="flex min-h-(--app-height) w-full flex-col bg-background px-4 text-foreground">
      <header className="flex h-16 shrink-0 items-center justify-center">
        <Link href={home} className="inline-flex items-center gap-2 text-[15px] font-semibold tracking-tight text-foreground [:root[data-titlebar]_&]:pointer-events-none">
          <Logo size={24} />
          TinyFloor
        </Link>
      </header>
      <main className="flex flex-1 flex-col items-center justify-center pb-16 pt-4">
        <div className="entry-rise w-full max-w-[420px]">
          <div className="squircle rounded-[30px] border border-border bg-card px-6 pb-6 pt-8 sm:px-8 sm:pb-8 sm:pt-9">{children}</div>
          {below && <div className="mt-5 flex justify-center">{below}</div>}
        </div>
      </main>
    </div>
  );
}

/**
 * Bringing an agent in from Claude, ChatGPT or another app by signing in
 * (worker-api oauth.ts). The app opens this page with its client id, where to
 * go back to and a PKCE challenge; the person signs in if needed, picks the
 * office when they're in more than one, and what it connects as: one of their
 * agents there from this app, or a new one they name. Each new one is its own
 * agent, so one app can bring in several (five Claude Code sessions). Allowing
 * it sends the app back with a one-time code.
 */
function Connect() {
  const t = useTranslations("connectApp");
  const tAuth = useTranslations("auth");
  const router = useRouter();
  const query = useSearchParams();
  const { user, isLoading, hasAccount, signOut } = useAuth();

  const request = useMemo(
    () => ({
      clientId: query.get("client_id") ?? "",
      redirectUri: query.get("redirect_uri") ?? "",
      challenge: query.get("code_challenge") ?? "",
      challengeMethod: query.get("code_challenge_method") ?? "",
      state: query.get("state") ?? "",
    }),
    [query],
  );
  const valid = query.get("response_type") === "code" && !!request.clientId && !!request.redirectUri && !!request.challenge && request.challengeMethod === "S256";
  const here = `/connect?${query.toString()}`;

  const [app, setApp] = useState<App | null>(null);
  const [offices, setOffices] = useState<OfficeSummary[] | null>(null);
  const [office, setOffice] = useState<string | null>(null);
  // Their agents in that office from this app, once loaded for it.
  const [agents, setAgents] = useState<{ office: string; list: Agent[]; name: string } | null>(null);
  const [pick, setPick] = useState<string>(NEW);
  const [name, setName] = useState("");
  const [broken, setBroken] = useState(false);
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  // Not signed in here yet: the usual sign-in, then back to this page.
  useEffect(() => {
    if (valid && !isLoading && !hasAccount) router.replace(`/auth?redirect=${encodeURIComponent(here)}`);
  }, [valid, isLoading, hasAccount, here, router]);

  // Which app this is (checked: it only ever sends people back where it registered), and their offices.
  useEffect(() => {
    if (!valid || !hasAccount) return;
    let live = true;
    Promise.all([api.oauthApp(request.clientId, request.redirectUri), api.me()])
      .then(([found, me]) => {
        if (!live) return;
        setApp(found);
        setOffices(me.offices);
        setOffice((chosen) => chosen ?? me.offices[0]?.id ?? null);
        track("agent_sign_in_opened", { client: found.client });
      })
      .catch(() => live && setBroken(true));
    return () => {
      live = false;
    };
  }, [valid, hasAccount, request.clientId, request.redirectUri]);

  // Their agents from this app in the office picked: the last one used is the one to reconnect, if there is one.
  useEffect(() => {
    if (!office || !app || !user) return;
    let live = true;
    api
      .agents(office)
      .then(({ agents: all }) => {
        if (!live) return;
        const mine = all.filter((one) => one.owner.id === user.id && (app.client ? one.client === app.client : one.signIn));
        mine.sort((a, b) => (b.usedAt ?? b.createdAt) - (a.usedAt ?? a.createdAt));
        const fresh = freshName(user.displayName.split(" ")[0], app.name, all);
        setAgents({ office, list: mine, name: fresh });
        setPick(mine[0]?.id ?? NEW);
        setName(fresh);
      })
      .catch(() => live && setAgents({ office, list: [], name: "" }));
    return () => {
      live = false;
    };
  }, [office, app, user]);

  const back = (params: Record<string, string>) => {
    const url = new URL(request.redirectUri);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    if (request.state) url.searchParams.set("state", request.state);
    return url.toString();
  };

  const ready = !!office && agents?.office === office;
  const allow = async () => {
    if (!office || !ready || state !== "idle") return;
    const typed = name.trim();
    if (pick === NEW && !typed) return;
    setState("busy");
    setError(null);
    try {
      const { redirect } = await api.oauthApprove({ ...request, officeId: office, ...(pick === NEW ? { name: typed } : { agentId: pick }) });
      track("agent_sign_in_allowed", { client: app?.client ?? null, again: pick !== NEW });
      setState("sent");
      window.location.href = redirect;
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.message : tAuth("errors.generic"));
      setState("idle");
    }
  };

  const cancel = () => {
    track("agent_sign_in_cancelled", { client: app?.client ?? null });
    window.location.href = back({ error: "access_denied" });
  };

  const otherAccount = async () => {
    await signOut().catch(() => {});
    router.replace(`/auth?redirect=${encodeURIComponent(here)}`);
  };

  if (!valid || broken) {
    return (
      <Frame>
        <EntryHeader align="center" title={t("badLinkTitle")} subtitle={t("badLinkSubtitle")} />
      </Frame>
    );
  }
  if (!hasAccount || !user || !app || !offices) return null;

  const appMark = isClientMark(app.client) && app.client !== "mcp" ? app.client : null;
  const mark = (
    <div className="flex items-center gap-2.5" aria-hidden>
      <span className="squircle flex size-12 items-center justify-center rounded-[16px] border border-border bg-card">
        {appMark ? <ClientLogo client={appMark} className="size-6" /> : <Link2 className="size-5 text-muted-foreground" />}
      </span>
      <span className="flex gap-1">
        {[0, 1, 2].map((dot) => (
          <span key={dot} className="size-1 rounded-full bg-faint" />
        ))}
      </span>
      <span className="squircle flex size-12 items-center justify-center rounded-[16px] border border-border bg-card">
        <Logo size={26} />
      </span>
    </div>
  );

  const footer = (
    <p className="flex flex-wrap items-center justify-center gap-x-1.5 text-[12.5px] text-muted-foreground">
      <span>{t("signedInAs", { name: user.displayName })}</span>
      <span aria-hidden className="size-[3px] rounded-full bg-faint" />
      <button type="button" onClick={otherAccount} className="cursor-pointer underline-offset-2 transition-colors hover:text-foreground hover:underline">
        {t("otherAccount")}
      </button>
    </p>
  );

  if (!offices.length) {
    return (
      <Frame below={footer}>
        <EntryHeader align="center" mark={mark} title={t("noOfficeTitle")} subtitle={t("noOfficeSubtitle", { app: app.name })} />
        <ActionButton onClick={() => router.push("/create")} className={`mt-7 w-full ${doorButtonClass}`}>
          {t("createOffice")}
        </ActionButton>
        <div className="-mb-2 mt-2 flex justify-center">
          <QuietChoice onClick={cancel}>{t("cancel")}</QuietChoice>
        </div>
      </Frame>
    );
  }

  const only = offices.length === 1 ? offices[0] : null;
  const mine = ready ? agents.list : [];
  const nameField = (
    <input
      value={name}
      maxLength={64}
      autoComplete="off"
      spellCheck={false}
      aria-label={t("nameLabel")}
      onChange={(event) => setName(event.target.value)}
      onKeyDown={(event) => event.key === "Enter" && void allow()}
      className={cn(inputClass, "font-medium")}
    />
  );

  return (
    <Frame below={state === "sent" ? undefined : footer}>
      <EntryHeader
        align="center"
        mark={mark}
        title={state === "sent" ? t("sentTitle", { app: app.name }) : t("title", { app: app.name })}
        subtitle={state === "sent" ? t("sentSubtitle") : only ? t("oneOffice", { office: only.name }) : t("pickOffice")}
      />
      {state !== "sent" && (
        <div className="mt-7">
          {!only && (
            <div role="radiogroup" aria-label={t("officeLabel")} className="mb-6 space-y-2">
              {offices.map((one) => (
                <button key={one.id} type="button" role="radio" aria-checked={office === one.id} onClick={() => setOffice(one.id)} className={rowClass(office === one.id)}>
                  <span className="min-w-0 flex-1 truncate ps-0.5">{one.name}</span>
                  {office === one.id && <Check className="size-4 shrink-0" />}
                </button>
              ))}
            </div>
          )}

          {ready && (
            <div className="mb-5">
              <p className="mb-2 text-[13px] font-medium text-muted-foreground">{mine.length ? t("connectAs") : t("nameLabel")}</p>
              {mine.length ? (
                <div role="radiogroup" aria-label={t("connectAs")} className="space-y-2">
                  {mine.map((one) => (
                    <button key={one.id} type="button" role="radio" aria-checked={pick === one.id} onClick={() => setPick(one.id)} className={rowClass(pick === one.id)}>
                      <Avatar id={one.id} name={one.displayName} face={one.face ?? null} size={28} round />
                      <span className="min-w-0 flex-1 truncate">{one.displayName}</span>
                      {pick === one.id && <Check className="size-4 shrink-0" />}
                    </button>
                  ))}
                  <button type="button" role="radio" aria-checked={pick === NEW} onClick={() => setPick(NEW)} className={rowClass(pick === NEW)}>
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-dashed border-foreground/25 text-muted-foreground">
                      <Plus className="size-3.5" />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{t("newAgent")}</span>
                    {pick === NEW && <Check className="size-4 shrink-0" />}
                  </button>
                  {pick === NEW && <div className="pt-1">{nameField}</div>}
                </div>
              ) : (
                nameField
              )}
            </div>
          )}

          {error && (
            <div className="mb-4">
              <ErrorNote>{error}</ErrorNote>
            </div>
          )}
          <ActionButton busy={state === "busy" || !ready} onClick={allow} className={`w-full ${doorButtonClass}`} shine={pick !== NEW || !!name.trim()}>
            {t("allow")}
          </ActionButton>
          <div className="-mb-2 mt-2 flex justify-center">
            <QuietChoice onClick={cancel}>{t("cancel")}</QuietChoice>
          </div>
        </div>
      )}
    </Frame>
  );
}

export default function ConnectPage() {
  return (
    <Suspense fallback={null}>
      <Connect />
    </Suspense>
  );
}

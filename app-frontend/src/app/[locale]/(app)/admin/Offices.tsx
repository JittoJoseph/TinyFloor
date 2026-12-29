"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Link } from "@/lib/i18n/navigation";
import { Calendar, Chats, CreditCard, MoreHorizontal, Office as OfficeIcon, Pencil, Trash2, X } from "web-shared/components/ui/icons";
import { IconButton } from "@/components/ui/IconButton";
import { Dialog } from "@/components/ui/Dialog";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/Menu";
import { Logo, ShellView } from "@/components/app/AppShell";
import { api, type AdminOffice, type AdminOfficeDetail, type AdminStanding, type PlanId } from "web-shared/lib/api";
import { usePlans } from "web-shared/lib/billing";
import { cn } from "web-shared/lib/utils";
import {
  AgentTag,
  Badge,
  CARD,
  CARD_LIST,
  CARD_ROW,
  clientName,
  Column,
  OfficeTile,
  Pic,
  DetailHeader,
  DetailState,
  DialogButton,
  Field,
  Figure,
  Figures,
  Flag,
  hours,
  Flagged,
  Live,
  Pick,
  PlanBadge,
  planName,
  Properties,
  Property,
  Row,
  Section,
  Short,
  Slot,
  Tab,
  usePaged,
  useRun,
  useSearch,
  When,
} from "./pieces";
import { UsageChart } from "./UsageChart";
import { CloseTicket, Messages, Reply, useTicket } from "./Thread";
import type { ViewProps } from "./views";

// The editor's drawing, loaded only when an office is opened here.
const LayoutPreview = dynamic(() => import("@/components/editor/LayoutPreview").then((module) => module.LayoutPreview), { ssr: false });

type Filter = "all" | AdminStanding;

/** The tabs over the list, by standing; Given only while some office is. */
const FILTERS: Array<{ id: AdminStanding; label: string }> = [
  { id: "paying", label: "Paying" },
  { id: "trial", label: "Trial" },
  { id: "given", label: "Given" },
  { id: "free", label: "Free" },
];

/**
 * Every office, the one with someone around most recently first: all of
 * them, or those paying, on the trial, given a plan by hand, or free. A row
 * has the office's name and owner, where the owner is and when anyone was
 * last around, and its plan as it has it. Picked, an office's page has its
 * figures (seats, meeting hours, who's on the floor), how it has its plan,
 * and its people; it can be renamed, given a plan without payment, or closed.
 */
export function Offices({ summary, picked, pick, open, recount }: ViewProps) {
  const [filter, setFilter] = useState<Filter>("all");
  const [typed, search, setTyped] = useSearch();
  const read = useCallback(
    (page: number) => api.adminOffices({ q: search, page, ...(filter === "all" ? {} : { standing: filter }) }).then(({ offices, ...paging }) => ({ ...paging, items: offices })),
    [search, filter],
  );
  const list = usePaged(read);
  const { offices } = summary.counts;

  return (
    <ShellView
      showDetail={!!picked}
      columnClassName="md:w-[360px]"
      column={
        <Column
          title="Offices"
          count={offices}
          search={{ value: typed, onChange: setTyped, placeholder: "Search by name or owner's email" }}
          tabs={
            <>
              <Tab active={filter === "all"} onClick={() => setFilter("all")} count={offices}>
                All
              </Tab>
              {FILTERS.map(
                (one) =>
                  (one.id !== "given" || summary.standings.given > 0 || filter === "given") && (
                    <Tab key={one.id} active={filter === one.id} onClick={() => setFilter(one.id)} count={summary.standings[one.id]}>
                      {one.label}
                    </Tab>
                  ),
              )}
            </>
          }
          loading={list.items === null}
          empty={list.error ? "Couldn't load them." : list.items?.length === 0 && (search ? "No office matches." : "No offices here.")}
          more={list.more}
        >
          {list.items?.map((office) => (
            <Row
              key={office.id}
              selected={office.id === picked}
              onClick={() => pick(office.id)}
              lead={<ListedOffice name={office.name} members={office.members} />}
              title={
                <>
                  <span className="truncate">{office.name}</span>
                </>
              }
              sub={<Flagged country={office.ownerCountry}>{office.ownerEmail ?? "No owner"}</Flagged>}
              aside={office.here > 0 ? <Live>{office.here} here</Live> : office.lastActiveAt ? <Short at={office.lastActiveAt} /> : "Never"}
              below={<PlanBadge office={office} />}
            />
          ))}
        </Column>
      }
    >
      {picked ? (
        <Office
          key={picked}
          id={picked}
          onBack={() => pick(null)}
          openPerson={(id) => open("people", id)}
          onChanged={() => {
            void list.reload();
            recount();
          }}
          onClosed={() => {
            pick(null);
            void list.reload();
            recount();
          }}
        />
      ) : (
        <Pick icon={<OfficeIcon />} title="Pick an office" note="Its seats, meeting hours, plan and people show here." />
      )}
    </ShellView>
  );
}

/**
 * An office's mark in the list, with how many are in it on its corner: only
 * for a team, so the many offices of one person stay quiet and teams stand out.
 */
function ListedOffice({ name, members }: { name: string; members: number }) {
  return (
    <span className="relative block">
      <OfficeTile name={name} size={38} />
      {members > 1 && (
        <span
          title={`${members} people`}
          className="absolute -bottom-1 -end-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--face-ring,var(--ui-card))] px-1 text-[10.5px] font-semibold tabular-nums text-foreground shadow-[0_0_0_2px_var(--face-ring,var(--ui-card)),inset_0_0_0_1px_var(--ui-border-strong)]"
        >
          {members}
        </span>
      )}
    </span>
  );
}

/** Quick picks for lengthening a trial; any number of days can be typed. */
const TRIAL_PICKS = [7, 14, 30];

function Office({
  id,
  onBack,
  openPerson,
  onChanged,
  onClosed,
}: {
  id: string;
  onBack: () => void;
  openPerson: (id: string) => void;
  onChanged: () => void;
  onClosed: () => void;
}) {
  const [detail, setDetail] = useState<AdminOfficeDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const plans = usePlans();
  // The conversation sits beside the office where there's room, and over it, on a button, where there isn't.
  const [chatting, setChatting] = useState(() => window.matchMedia("(min-width: 1400px)").matches);

  useEffect(() => {
    let live = true;
    api.adminOffice(id).then(
      (found) => live && setDetail(found),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [id, round]);

  if (!detail) return <DetailState error={failed ? "Couldn't load this office." : undefined} />;
  const { office, members } = detail;
  const allowance = plans?.plans.find((plan) => plan.id === office.plan)?.meetingHours;
  const seats = office.seats > 0 ? Math.min(1, office.members / office.seats) : 0;

  return (
    <div className="relative flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <DetailHeader
          onBack={onBack}
          lead={<OfficeTile name={office.name} size={52} />}
          title={office.name}
          sub={
            <>
              Made <When at={office.createdAt} />
            </>
          }
          actions={
            <>
              <IconButton label="Conversation" size="sm" tone={chatting ? "solid" : "soft"} icon={<Chats />} onClick={() => setChatting((now) => !now)} />
              <OfficeActions
                office={office}
                onChanged={() => {
                  setRound((n) => n + 1);
                  onChanged();
                }}
                onClosed={onClosed}
              />
            </>
          }
        />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-2xl px-4 pb-10 pt-2 sm:px-8">
            <Figures>
              <Figure
                label="Seats"
                value={
                  <>
                    {office.members}
                    <span className="text-faint"> / {office.seats}</span>
                  </>
                }
                note={
                  <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-muted">
                    <span className={cn("block h-full rounded-full", seats >= 1 ? "bg-warn" : "bg-foreground/60")} style={{ width: `${seats * 100}%` }} />
                  </span>
                }
              />
              <Figure
                label="Meeting hours"
                value={
                  <>
                    {hours(office.meetingSeconds)}
                    {allowance !== undefined && <span className="text-faint"> / {allowance}</span>}
                  </>
                }
                note="This month"
              />
              <Figure label="On the floor" value={office.here > 0 ? <span className="text-ok">{office.here}</span> : "0"} note={office.here > 0 ? "Right now" : "Nobody now"} />
              <Figure label="Last active" value={office.here > 0 ? "Now" : office.lastActiveAt ? <When at={office.lastActiveAt} /> : "Never"} />
            </Figures>

            <Section title="Time together">
              <div className={cn(CARD, "p-4 sm:p-5")}>
                <UsageChart key={office.id} office={office.id} />
              </div>
            </Section>

            <Section title="Plan">
              <Properties>
                <Property icon={<CreditCard />} label="Plan">
                  <PlanBadge office={office} />
                </Property>
                <Property icon={<CreditCard />} label="Paid">
                  {office.standing === "trial"
                    ? "Nothing yet: on the free trial"
                    : office.standing === "given"
                      ? "Given without payment"
                      : office.standing === "free"
                        ? "Nothing"
                        : office.billing === "past_due"
                          ? "Through Creem; the last card payment failed"
                          : office.cancelAt
                            ? "Through Creem, until it ends"
                            : "Through Creem"}
                </Property>
                {office.standing === "trial" && !!office.trialEndsAt && (
                  <Property icon={<Calendar />} label="Trial ends">
                    <When at={office.trialEndsAt} />
                  </Property>
                )}
                {office.cancelAt && (
                  <Property icon={<Calendar />} label="Ends">
                    <When at={office.cancelAt} />
                  </Property>
                )}
              </Properties>
            </Section>

            <Section
              title="Layout"
              aside={
                <Link
                  href={`/admin/office-layout?${new URLSearchParams({ office: office.id })}`}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-muted px-3 text-[12.5px] font-medium text-foreground transition-colors hover:bg-foreground/[0.08] [&_svg]:size-3.5"
                >
                  <Pencil /> Edit layout
                </Link>
              }
            >
              <LayoutPreview key={office.id} officeId={office.id} />
            </Section>

            <Section title="People" aside={members.length}>
              <ul className={CARD_LIST}>
                {members.map((member) => (
                  <li key={member.id}>
                    <button type="button" onClick={() => openPerson(member.id)} className={CARD_ROW}>
                      <Pic id={member.id} name={member.displayName} face={member.face} size={34} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] font-medium">{member.displayName}</span>
                        {member.email && <span className="block truncate text-[12px] text-muted-foreground">{member.email}</span>}
                      </span>
                      <Slot width="w-5">{member.country && <Flag code={member.country} />}</Slot>
                      <Slot width="w-16">
                        <Badge>{member.owner ? "Owner" : member.role === "admin" ? "Admin" : "Member"}</Badge>
                      </Slot>
                      <span className="hidden w-16 shrink-0 justify-end text-[12px] tabular-nums text-muted-foreground sm:flex">
                        {member.here ? <Live>Here</Live> : <Short at={member.lastActiveAt} />}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Section>

            {detail.agents.length > 0 && (
              <Section title="Agents" aside={detail.agents.length}>
                <ul className={CARD_LIST}>
                  {detail.agents.map((agent) => (
                    <li key={agent.id}>
                      <button type="button" onClick={() => openPerson(agent.id)} className={CARD_ROW}>
                        <Pic id={agent.id} name={agent.displayName} face={agent.face} size={34} agent />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className="truncate text-[13.5px] font-medium">{agent.displayName}</span>
                            <AgentTag client={agent.client} name={agent.displayName} />
                          </span>
                          <span className="block truncate text-[12px] text-muted-foreground">
                            {clientName(agent.client)}
                            {agent.ownerName && ` · added by ${agent.ownerName}`}
                          </span>
                        </span>
                        <span className="w-16 shrink-0 text-end text-[12px] tabular-nums text-muted-foreground">
                          <Short at={agent.lastActiveAt} />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
          </div>
        </div>
      </div>
      {chatting && <OfficeChat key={office.id} office={office} ticket={detail.ticket} onHide={() => setChatting(false)} />}
    </div>
  );
}

/**
 * The office's conversation with the team, beside its page: what's been
 * said, and the team's next words. With none open, writing starts one: it
 * turns up in Chat for everyone in the office, as the TinyFloor team, and
 * notifies them.
 */
function OfficeChat({ office, ticket, onHide }: { office: AdminOffice; ticket: AdminOfficeDetail["ticket"]; onHide: () => void }) {
  const [id, setId] = useState(ticket?.id ?? null);
  const { detail, reload, setDetail } = useTicket(id);
  const open = detail?.ticket.status === "open";
  return (
    <aside className="absolute inset-0 z-20 flex flex-col bg-card min-[1400px]:static min-[1400px]:z-auto min-[1400px]:w-[380px] min-[1400px]:shrink-0 min-[1400px]:border-s min-[1400px]:border-border">
      <header className="flex min-h-[84px] shrink-0 items-center gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-semibold tracking-tight">Conversation</h3>
          <p className="truncate text-[12.5px] text-muted-foreground">
            {!id ? "Nothing said yet" : !detail ? "Reading" : open ? `Open, in ${office.name}'s Chat` : "Closed"}
          </p>
        </div>
        {open && (
          <CloseTicket
            id={id!}
            whose={`${office.name}'s`}
            onClosed={() => setDetail((now) => now && { ...now, ticket: { ...now.ticket, status: "closed", closedAt: Date.now() } })}
          />
        )}
        <IconButton label="Hide" size="sm" icon={<X />} onClick={onHide} />
      </header>
      {id && !detail ? (
        <DetailState />
      ) : (
        <Messages
          ticketId={id}
          messages={detail?.messages ?? []}
          seenBefore={detail?.seenBefore}
          reads={detail?.reads}
          onChanged={reload}
          empty={
            <div className="max-w-64">
              <Logo size={40} className="mx-auto" />
              <p className="mt-3 text-[14px] font-semibold">Nothing said with {office.name} yet</p>
              <p className="mt-1 text-[12.5px] text-muted-foreground">Write first: it shows in Chat for everyone there, from the TinyFloor team, and notifies them.</p>
            </div>
          }
        />
      )}
      <Reply
        placeholder={`Message everyone in ${office.name}`}
        note={open ? "Ctrl+Enter sends." : "Starts a conversation in their Chat."}
        send={async (text) => {
          if (open) await api.adminHelpReply(id!, text);
          else setId((await api.adminWriteToOffice(office.id, text)).id);
          reload();
        }}
      />
    </aside>
  );
}

/**
 * The things that change an office, kept out of the way: behind a menu, and
 * the two that matter (a plan without payment, closing it) only once the
 * office's name has been typed out. A plan can't be given while the office
 * pays through Creem, and a plan that still renews has to be cancelled
 * before the office can close.
 */
function OfficeActions({ office, onChanged, onClosed }: { office: AdminOffice; onChanged: () => void; onClosed: () => void }) {
  const [asking, setAsking] = useState<"rename" | "plan" | "trial" | "close" | null>(null);
  const [name, setName] = useState(office.name);
  const [plan, setPlan] = useState<PlanId>(office.plan as PlanId);
  // Pro's size, given with it.
  const [seats, setSeats] = useState(office.seats);
  const sizes = usePlans()?.sizes ?? [];
  const samePlan = plan === office.plan && (plan === "free" || seats === office.seats);
  const [typed, setTyped] = useState("");
  const [days, setDays] = useState("14");
  // When the dialog opened: what a new trial counts from.
  const [openedAt, setOpenedAt] = useState(0);
  const { busy, error, run, clear } = useRun();
  const paid = !!office.billing;
  const confirmed = typed.trim() === office.name;
  // A trial can be lengthened while one runs, or started again on Free; a paid or given plan has none.
  const trialable = office.standing === "trial" || office.standing === "free";
  const count = Number(days);
  const fine = Number.isInteger(count) && count >= 1 && count <= 365;
  const from = office.standing === "trial" && office.trialEndsAt && office.trialEndsAt > openedAt ? office.trialEndsAt : openedAt;

  const ask = (what: "rename" | "plan" | "trial" | "close") => {
    setName(office.name);
    setPlan(office.plan as PlanId);
    setSeats(office.plan === "free" ? (sizes[0]?.seats ?? 15) : office.seats);
    setTyped("");
    setDays("14");
    setOpenedAt(Date.now());
    clear();
    setAsking(what);
  };
  const close = () => setAsking(null);
  const act = async (action: () => Promise<unknown>, after: () => void) => {
    if (!(await run(action))) return;
    close();
    after();
  };

  const typeToConfirm = (
    <label className="mt-4 block">
      <span className="text-[12.5px] text-muted-foreground">
        Type <span className="font-semibold text-foreground">{office.name}</span> to confirm
      </span>
      <span className="mt-1.5 block">
        <Field value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" spellCheck={false} />
      </span>
    </label>
  );
  const problem = error && <p className="mt-2 text-[12.5px] text-destructive">{error}</p>;

  return (
    <>
      <Menu align="end" width={240} trigger={<IconButton label="Manage" size="sm" tone="soft" icon={<MoreHorizontal />} />}>
        <MenuItem icon={<Pencil />} onSelect={() => ask("rename")}>
          Rename
        </MenuItem>
        <MenuItem
          icon={<Calendar />}
          disabled={!trialable}
          onSelect={() => ask("trial")}
          hint={office.standing === "paying" ? "Pays through Creem" : office.standing === "given" ? "Pro given by hand" : undefined}
        >
          {office.standing === "free" ? "Start a trial" : "Extend trial"}
        </MenuItem>
        <MenuItem icon={<CreditCard />} disabled={paid} onSelect={() => ask("plan")} hint={paid ? "Pays through Creem" : undefined}>
          Change plan without payment
        </MenuItem>
        <MenuSeparator />
        <MenuItem danger icon={<Trash2 />} onSelect={() => ask("close")}>
          Close office
        </MenuItem>
      </Menu>

      <Dialog
        open={asking === "rename"}
        onClose={close}
        title="Rename office"
        closeLabel="Close"
        footer={
          <>
            <DialogButton onClick={close}>Cancel</DialogButton>
            <DialogButton solid disabled={busy || !name.trim() || name.trim() === office.name} onClick={() => act(() => api.adminUpdateOffice(office.id, { name }), onChanged)}>
              Save
            </DialogButton>
          </>
        }
      >
        <Field value={name} onChange={(event) => setName(event.target.value)} maxLength={48} />
        {problem}
      </Dialog>

      <Dialog
        open={asking === "plan"}
        onClose={close}
        title="Change plan without payment"
        description="The office gets the plan's seats and meeting hours at once, and nobody is charged. Use it for friends, partners, support cases, and room for a team before it pays."
        closeLabel="Close"
        footer={
          <>
            <DialogButton onClick={close}>Cancel</DialogButton>
            <DialogButton
              solid
              disabled={busy || !confirmed || samePlan}
              onClick={() => act(() => api.adminUpdateOffice(office.id, plan === "pro" ? { plan, seats } : { plan }), onChanged)}
            >
              Change plan
            </DialogButton>
          </>
        }
      >
        <div role="radiogroup" aria-label="Plan" className="flex h-10 items-center rounded-full bg-muted p-1">
          {(["free", "pro"] as PlanId[]).map((one) => (
            <button
              key={one}
              type="button"
              role="radio"
              aria-checked={plan === one}
              onClick={() => setPlan(one)}
              className={cn(
                "h-8 flex-1 cursor-pointer rounded-full text-[13px] font-medium transition-colors",
                plan === one ? "bg-card text-foreground shadow-[0_0_0_1px_var(--ui-border)]" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {planName(one)}
              {office.plan === one && <span className="text-muted-foreground"> · now</span>}
            </button>
          ))}
        </div>
        {plan === "pro" && sizes.length > 1 && (
          <div role="radiogroup" aria-label="Size" className="mt-2 flex h-10 items-center rounded-full bg-muted p-1">
            {sizes.map((size) => (
              <button
                key={size.seats}
                type="button"
                role="radio"
                aria-checked={seats === size.seats}
                onClick={() => setSeats(size.seats)}
                className={cn(
                  "h-8 flex-1 cursor-pointer rounded-full text-[13px] font-medium tabular-nums transition-colors",
                  seats === size.seats ? "bg-card text-foreground shadow-[0_0_0_1px_var(--ui-border)]" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {size.seats}
                {office.plan === "pro" && office.seats === size.seats && <span className="text-muted-foreground"> · now</span>}
              </button>
            ))}
          </div>
        )}
        {plan === "pro" && seats < office.members && (
          <p className="mt-2 text-[12.5px] text-muted-foreground">
            {office.members} people are members: only {seats} can be on the floor at once, and nobody new can join.
          </p>
        )}
        {typeToConfirm}
        {problem}
      </Dialog>

      <Dialog
        open={asking === "trial"}
        onClose={close}
        title={office.standing === "free" ? "Start a trial" : "Extend the trial"}
        description={
          office.standing === "free"
            ? "The office goes back to Pro for this long, with everything the trial has, and nobody is charged."
            : "The trial runs this much longer. Nobody is charged, and nothing else changes."
        }
        closeLabel="Close"
        footer={
          <>
            <DialogButton onClick={close}>Cancel</DialogButton>
            <DialogButton solid disabled={busy || !fine} onClick={() => act(() => api.adminExtendTrial(office.id, count), onChanged)}>
              {office.standing === "free" ? "Start trial" : "Extend trial"}
            </DialogButton>
          </>
        }
      >
        <div className="flex items-center gap-2">
          {TRIAL_PICKS.map((pick) => (
            <button
              key={pick}
              type="button"
              onClick={() => setDays(String(pick))}
              className={cn(
                "h-9 cursor-pointer rounded-full px-3.5 text-[13px] font-medium tabular-nums transition-colors",
                days === String(pick) ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground",
              )}
            >
              {pick} days
            </button>
          ))}
          <label className="ms-auto flex items-center gap-2 text-[13px] text-muted-foreground">
            <span className="w-20">
              <Field value={days} onChange={(event) => setDays(event.target.value.replace(/\D/g, "").slice(0, 3))} inputMode="numeric" aria-label="Days" />
            </span>
            days
          </label>
        </div>
        <p className="mt-3 text-[12.5px] text-muted-foreground">
          {fine ? (
            <>
              Ends <span className="font-medium text-foreground">{new Date(from + count * 86_400_000).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}</span>
            </>
          ) : (
            "Between 1 and 365 days."
          )}
        </p>
        {problem}
      </Dialog>

      <Dialog
        open={asking === "close"}
        onClose={close}
        title={`Close ${office.name}?`}
        description="Its floor, chat, members and invite link go now, for everyone in it. A plan that still renews has to be cancelled first; one already cancelled ends straight away. This can't be undone."
        closeLabel="Close"
        footer={
          <>
            <DialogButton onClick={close}>Cancel</DialogButton>
            <DialogButton danger disabled={busy || !confirmed} onClick={() => act(() => api.adminDeleteOffice(office.id), onClosed)}>
              Close office
            </DialogButton>
          </>
        }
      >
        {typeToConfirm}
        {problem}
      </Dialog>
    </>
  );
}

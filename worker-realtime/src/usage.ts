/** What a room has used since it last wrote to `usage_daily`. */
interface Pending {
  peak: number;
  personMs: number;
  sfuMs: number;
  /** Time in calls on the floor, and the part of it with video coming in (absent in rows written before they were counted). */
  callMs?: number;
  callVideoMs?: number;
  since: number;
}

/** One report never adds more than this: a socket that went quiet without closing doesn't count for days. */
const MAX_CALL_MS = 12 * 60 * 60_000;

export const HOUR_MS = 60 * 60_000;
/** A busy room that never empties still writes at least this often. */
const FLUSH_EVERY_MS = HOUR_MS;

/**
 * Usage totals for one room, kept in its own SQLite and added to D1 when the
 * room empties or an hour has passed, with when the office was last used
 * (offices.active_at). Writes stay proportional to active rooms, not to
 * people or messages.
 */
export class Usage {
  constructor(
    private readonly sql: SqlStorage,
    private readonly db: D1Database,
  ) {
    sql.exec("CREATE TABLE IF NOT EXISTS usage_pending (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL)");
    // Who was here today, only to count each person once; gone a day later.
    sql.exec("CREATE TABLE IF NOT EXISTS usage_people (day TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (day, user_id)) WITHOUT ROWID");
  }

  /** This person was in the room on that day. */
  was(userId: string, day: string): void {
    this.sql.exec("INSERT OR IGNORE INTO usage_people (day, user_id) VALUES (?, ?)", day, userId);
  }

  /**
   * Someone left after `ms` in the room, `meetingMs` of it at a meeting table,
   * with `present` people in the room at the time. The peak is taken here
   * rather than on arrival: the busiest the room ever was is a moment someone
   * then left, and this way an arrival costs no write at all.
   */
  stayed(ms: number, meetingMs: number, present: number, now: number): void {
    const pending = this.read(now);
    pending.personMs += Math.max(0, ms);
    pending.sfuMs += Math.max(0, meetingMs);
    pending.peak = Math.max(pending.peak, present);
    this.write(pending);
  }

  called(ms: number, videoMs: number, now: number): void {
    if (ms <= 0) return;
    const pending = this.read(now);
    pending.callMs = (pending.callMs ?? 0) + Math.min(ms, MAX_CALL_MS);
    pending.callVideoMs = (pending.callVideoMs ?? 0) + Math.min(Math.max(0, videoMs), ms, MAX_CALL_MS);
    this.write(pending);
  }

  due(present: number, now: number): boolean {
    const pending = this.peek();
    if (!pending || (pending.personMs === 0 && pending.sfuMs === 0 && !pending.callMs && pending.peak === 0)) return false;
    return present === 0 || now - pending.since >= FLUSH_EVERY_MS;
  }

  /**
   * Adds what is pending to the day's row: today's, unless told otherwise. The pending totals are cleared first
   * and put back if the write fails, so nothing is counted twice.
   */
  async flush(room: string, present: number, now: number, day = dayOf(now)): Promise<void> {
    const pending = this.peek();
    if (!pending) return;
    // Whole minutes are written; what's left over waits for the next write, so short visits add up instead of rounding away.
    const minutes = (ms = 0) => Math.floor(ms / 60_000);
    const personMinutes = minutes(pending.personMs);
    const sfuMinutes = minutes(pending.sfuMs);
    const callMinutes = minutes(pending.callMs);
    const callVideoMinutes = minutes(pending.callVideoMs);
    const left = (ms = 0) => ms - minutes(ms) * 60_000;
    this.write({
      peak: present,
      personMs: left(pending.personMs),
      sfuMs: left(pending.sfuMs),
      callMs: left(pending.callMs),
      callVideoMs: left(pending.callVideoMs),
      since: now,
    });
    const people = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM usage_people WHERE day = ?", day).one().n;
    this.sql.exec("DELETE FROM usage_people WHERE day < ?", dayOf(now - 24 * HOUR_MS));
    try {
      await this.db.batch([
        this.db
          .prepare(
            `INSERT INTO usage_daily (day, office_id, peak_people, person_minutes, sfu_minutes, call_minutes, call_video_minutes, people)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT (day, office_id) DO UPDATE SET
               peak_people = MAX(peak_people, excluded.peak_people),
               person_minutes = person_minutes + excluded.person_minutes,
               sfu_minutes = sfu_minutes + excluded.sfu_minutes,
               call_minutes = call_minutes + excluded.call_minutes,
               call_video_minutes = call_video_minutes + excluded.call_video_minutes,
               people = MAX(COALESCE(people, 0), excluded.people)`,
          )
          .bind(day, room, pending.peak, personMinutes, sfuMinutes, callMinutes, callVideoMinutes, people),
        // Someone was just there (or still is). The lobby isn't an office, so it changes nothing.
        markActive(this.db, room, now),
      ]);
    } catch (error) {
      // Only the whole minutes left pending: what was over them is still there.
      const current = this.read(now);
      this.write({
        peak: Math.max(current.peak, pending.peak),
        personMs: current.personMs + personMinutes * 60_000,
        sfuMs: current.sfuMs + sfuMinutes * 60_000,
        callMs: (current.callMs ?? 0) + callMinutes * 60_000,
        callVideoMs: (current.callVideoMs ?? 0) + callVideoMinutes * 60_000,
        since: pending.since,
      });
      console.error("usage write failed", room, error);
    }
  }

  private peek(): Pending | null {
    const row = this.sql.exec<{ value: string }>("SELECT value FROM usage_pending WHERE id = 1").toArray()[0];
    return row ? (JSON.parse(row.value) as Pending) : null;
  }

  private read(now: number): Pending {
    return this.peek() ?? { peak: 0, personMs: 0, sfuMs: 0, since: now };
  }

  private write(pending: Pending): void {
    this.sql.exec(
      "INSERT INTO usage_pending (id, value) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET value = excluded.value",
      JSON.stringify(pending),
    );
  }
}

/** The office was used just now: on its floor, or in its chat. */
export function markActive(db: D1Database, officeId: string, now: number): D1PreparedStatement {
  return db.prepare("UPDATE offices SET active_at = MAX(COALESCE(active_at, 0), ?) WHERE id = ?").bind(now, officeId);
}

/** Someone was on a floor just now: when they were last around, as the admin lists show it. */
export function markPersonActive(db: D1Database, userId: string, now: number): D1PreparedStatement {
  return db.prepare("UPDATE users SET last_active_at = MAX(COALESCE(last_active_at, 0), ?) WHERE id = ?").bind(now, userId);
}

/** `YYYY-MM-DD` in UTC. */
export function dayOf(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

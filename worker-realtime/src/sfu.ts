/**
 * Longer than this for an answer from the SFU, and the request fails. Closing
 * tracks and changing a layer give up sooner: nothing in them is lost by
 * that (a close is tried again, a layer asked for again), and each one held
 * up everything else that person asked for while the SFU was slow.
 */
const REQUEST_TIMEOUT_MS = 8_000;
const SMALL_REQUEST_TIMEOUT_MS = 4_000;
const API_BASE = "https://rtc.live.cloudflare.com/v1";
/** A close tried again after a moment, spread so a room's worth don't all go at once. */
const CLOSE_RETRY_MS = 500;
const CLOSE_RETRY_SPREAD_MS = 1_000;
/** This many timeouts within the window, and the SFU is struggling: closes aren't tried again on top. */
const STRUGGLING_TIMEOUTS = 3;
const STRUGGLING_WINDOW_MS = 10_000;

export interface SfuTrack {
  location: "local" | "remote";
  mid?: string;
  sessionId?: string;
  trackName: string;
  simulcast?: { preferredRid: string; priorityOrdering: "none" | "asciibetical"; ridNotAvailable: "none" | "asciibetical" };
}

export interface TracksResponse {
  requiresImmediateRenegotiation?: boolean;
  sessionDescription?: { type: "offer" | "answer"; sdp: string };
  tracks?: { mid?: string; trackName?: string; errorCode?: string; errorDescription?: string }[];
}

export class SfuError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/**
 * Cloudflare Realtime SFU over HTTPS. The SFU has no rooms, only sessions (one
 * peer connection each) and named tracks; the Room object decides who may see what.
 */
export class SfuApi {
  /** When requests last timed out, for `struggling`. */
  private timeouts: number[] = [];

  constructor(
    private readonly appId: string | undefined,
    private readonly secret: string | undefined,
  ) {}

  async newSession(): Promise<string> {
    const result = await this.request<{ sessionId: string }>("POST", "/sessions/new");
    return result.sessionId;
  }

  /**
   * Adds tracks to a session. Some can fail while others go through: each one
   * comes back with its own `errorCode`, and the SFU's offer or answer covers
   * the rest, so the caller decides; only a failed request as a whole throws.
   */
  newTracks(sessionId: string, tracks: SfuTrack[], offerSdp?: string): Promise<TracksResponse> {
    return this.request(
      "POST",
      `/sessions/${sessionId}/tracks/new`,
      {
        ...(offerSdp ? { sessionDescription: { type: "offer", sdp: offerSdp } } : {}),
        tracks,
      },
      true,
    );
  }

  async renegotiate(sessionId: string, answerSdp: string): Promise<void> {
    await this.request("PUT", `/sessions/${sessionId}/renegotiate`, {
      sessionDescription: { type: "answer", sdp: answerSdp },
    });
  }

  updateTracks(sessionId: string, tracks: SfuTrack[]): Promise<TracksResponse> {
    return this.request("PUT", `/sessions/${sessionId}/tracks/update`, { tracks }, false, SMALL_REQUEST_TIMEOUT_MS);
  }

  /** Stops the tracks' data straight away, without renegotiating the connection. */
  async closeTracks(sessionId: string, mids: string[]): Promise<void> {
    if (!mids.length) return;
    const close = () =>
      this.request("PUT", `/sessions/${sessionId}/tracks/close`, { tracks: mids.map((mid) => ({ mid })), force: true }, false, SMALL_REQUEST_TIMEOUT_MS);
    // Tried again once when the SFU didn't answer or failed itself: a track the room has let go of but left
    // open keeps sending until that person's connection closes. Not while the SFU is struggling, though:
    // every client's retries on top were what kept it there.
    await close().catch(async (error: unknown) => {
      if (!(error instanceof SfuError) || !(error.code === "sfu_timeout" || error.code.startsWith("sfu_http_5"))) throw error;
      if (this.struggling()) throw error;
      await new Promise((resolve) => setTimeout(resolve, CLOSE_RETRY_MS + Math.random() * CLOSE_RETRY_SPREAD_MS));
      await close();
    });
  }

  private struggling(): boolean {
    const since = Date.now() - STRUGGLING_WINDOW_MS;
    this.timeouts = this.timeouts.filter((at) => at > since);
    return this.timeouts.length >= STRUGGLING_TIMEOUTS;
  }

  private async request<T>(method: string, path: string, body?: unknown, partial = false, timeout = REQUEST_TIMEOUT_MS): Promise<T> {
    if (!this.appId || !this.secret) throw new SfuError("sfu_unavailable");
    // A request that hangs fails on its own (sfu_timeout), so the room's queue of someone's requests moves on only
    // once it has: two at once on one session is what the queue is there to stop (room.ts sfu).
    const response = await fetch(`${API_BASE}/apps/${this.appId}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.secret}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    }).catch((error: unknown) => this.timedOut(error));
    // The body is read under the same timeout: one that stalls after the headers is a timeout too, not an empty success.
    const result = (await response.json().catch((error: unknown) => (error instanceof SyntaxError ? {} : this.timedOut(error)))) as T & {
      errorCode?: string;
      errorDescription?: string;
    };
    const trackError = (result as TracksResponse).tracks?.find((track) => track.errorCode);
    if (!response.ok || result.errorCode || trackError) {
      // Each refusal in the worker's logs, by what was asked and why, so a meeting that
      // lost its sound can be traced to it; the session's id is left out of the path.
      console.warn("sfu request failed", {
        method,
        path: path.replace(/^\/sessions\/[^/]+/, "/sessions/:id"),
        status: response.status,
        code: result.errorCode ?? trackError?.errorCode ?? null,
        description: result.errorDescription ?? trackError?.errorDescription ?? null,
      });
    }
    if (!response.ok || result.errorCode) throw new SfuError(result.errorCode ?? `sfu_http_${response.status}`);
    if (trackError?.errorCode && !partial) throw new SfuError(trackError.errorCode);
    return result;
  }

  private timedOut(error: unknown): never {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      this.timeouts.push(Date.now());
      throw new SfuError("sfu_timeout");
    }
    throw error;
  }
}

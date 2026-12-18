import { LAYER_RID, VIDEO_QUALITIES, type MediaKind, type VideoQuality } from "shared-protocol";

/**
 * Longer than this for an answer from the SFU, and the request fails. Closing
 * tracks and changing a layer give up sooner: nothing in them is lost by that
 * (a close is tried again, a layer asked for again).
 */
const REQUEST_TIMEOUT_MS = 8_000;
const SMALL_REQUEST_TIMEOUT_MS = 4_000;
const API_BASE = "https://rtc.live.cloudflare.com/v1";
/** A close tried again after a moment, spread so many at once don't all go again at once. */
const CLOSE_RETRY_MS = 500;
const CLOSE_RETRY_SPREAD_MS = 1_000;
/**
 * At most this many requests out at once from one SfuApi. Workers let six
 * wait for response headers at once and queue the rest, and an SFU request
 * has none until it's done: queued there, its timeout ran out before it was
 * even sent. Queued here instead, its timeout starts when it goes. A route
 * request makes two at most; a room closing what several people left behind
 * makes more.
 */
const MAX_IN_FLIGHT = 5;
/** Taking longer than this, a request is logged. */
const SLOW_MS = 2_000;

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
 * peer connection each) and named tracks. Each browser's requests come through
 * the route (sfu-route.ts) with grants from its room, which decides who may see what.
 */
export class SfuApi {
  private inFlight = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly appId: string | undefined,
    private readonly secret: string | undefined,
  ) {}

  async newSession(): Promise<string> {
    const result = await this.request<{ sessionId: string }>("POST", "/sessions/new", undefined, { timeout: SMALL_REQUEST_TIMEOUT_MS });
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
      { partial: true },
    );
  }

  async renegotiate(sessionId: string, answerSdp: string): Promise<void> {
    await this.request("PUT", `/sessions/${sessionId}/renegotiate`, { sessionDescription: { type: "answer", sdp: answerSdp } });
  }

  updateTracks(sessionId: string, tracks: SfuTrack[]): Promise<TracksResponse> {
    return this.request("PUT", `/sessions/${sessionId}/tracks/update`, { tracks }, { timeout: SMALL_REQUEST_TIMEOUT_MS });
  }

  /** Stops the tracks' data straight away, without renegotiating the connection. */
  async closeTracks(sessionId: string, mids: string[]): Promise<void> {
    if (!mids.length) return;
    const close = () =>
      this.request("PUT", `/sessions/${sessionId}/tracks/close`, { tracks: mids.map((mid) => ({ mid })), force: true }, { timeout: SMALL_REQUEST_TIMEOUT_MS });
    // Left open, a track keeps sending until that person's connection closes: tried once more when the SFU didn't
    // answer or failed itself.
    try {
      await close();
    } catch (error) {
      if (!(error instanceof SfuError) || !(error.code === "sfu_timeout" || error.code.startsWith("sfu_http_5"))) throw error;
      await new Promise((resolve) => setTimeout(resolve, CLOSE_RETRY_MS + Math.random() * CLOSE_RETRY_SPREAD_MS));
      await close();
    }
  }

  private async request<T>(
    method: string,
    path: string,
    body: unknown,
    { partial = false, timeout = REQUEST_TIMEOUT_MS }: { partial?: boolean; timeout?: number } = {},
  ): Promise<T> {
    if (!this.appId || !this.secret) throw new SfuError("sfu_unavailable");
    if (this.inFlight >= MAX_IN_FLIGHT) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.inFlight++;
    const started = Date.now();
    try {
      return await this.send<T>(method, path, body, partial, timeout);
    } finally {
      const ms = Date.now() - started;
      if (ms > SLOW_MS) console.warn("sfu request slow", { path: shortPath(path), ms });
      this.inFlight--;
      this.waiting.shift()?.();
    }
  }

  private async send<T>(method: string, path: string, body: unknown, partial: boolean, timeout: number): Promise<T> {
    // A request that hangs fails on its own (sfu_timeout).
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
        path: shortPath(path),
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
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) throw new SfuError("sfu_timeout");
    throw error;
  }
}

/** The session's id left out, for the logs. */
function shortPath(path: string): string {
  return path.replace(/^\/sessions\/[^/]+/, "/sessions/:id");
}

/**
 * A camera whose layer is missing falls back to another. A screen doesn't:
 * a still screen sends next to nothing, so the SFU's estimate stays low and it
 * would keep forwarding the thumbnail to a viewer who has the screen full size.
 */
export function simulcast(kind: MediaKind, quality: unknown): NonNullable<SfuTrack["simulcast"]> {
  return {
    preferredRid: LAYER_RID[qualityOf(quality)],
    // The layer asked for, whatever the SFU estimates: its step-down held people who also send a camera at 360p
    // on links with room to spare. Viewers step a camera down themselves when it strains (videoStrain.ts).
    priorityOrdering: "none",
    ridNotAvailable: kind === "screen" ? "none" : "asciibetical",
  };
}

export function qualityOf(quality: unknown): VideoQuality {
  return VIDEO_QUALITIES.includes(quality as VideoQuality) ? (quality as VideoQuality) : "low";
}

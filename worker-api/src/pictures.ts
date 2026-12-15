import { PICTURE_MAX, PICTURE_VERSION, readFace, writeFace } from "shared-protocol";
import { HttpError, json } from "./http";
import type { Router } from "./router";
import { requireAccount, requireUser } from "./session";

/**
 * Profile photos (shared-protocol profile.ts). The browser crops and shrinks
 * one to 256 px before it's sent; it's kept in the files bucket under the
 * person, one at a time, and served at an address with its version in it, so
 * it's cached for good and a new one is a new address.
 */
const keyOf = (userId: string) => `pic/${userId}`;

/** What the bytes say they are: a photo comes as WebP, JPEG or PNG, nothing else. */
function pictureType(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  const text = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
  return null;
}

export function pictureRoutes(router: Router): void {
  router
    .add("POST", "/v1/me/picture", async ({ request, env, ctx }) => {
      const user = await requireAccount(env, request, ctx);
      if (env.UPLOAD_LIMIT && !(await env.UPLOAD_LIMIT.limit({ key: user.id })).success) {
        throw new HttpError(429, "slow_down", "Too many photos at once. Try again in a minute.");
      }
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (!bytes.byteLength) throw new HttpError(400, "empty_file", "That photo is empty");
      if (bytes.byteLength > PICTURE_MAX) throw new HttpError(413, "too_big", "That photo is too big");
      const type = pictureType(bytes);
      if (!type) throw new HttpError(415, "bad_type", "Use a JPEG, PNG or WebP photo");

      const version = Date.now().toString(36);
      await env.FILES.put(keyOf(user.id), bytes, { httpMetadata: { contentType: type }, customMetadata: { version } });
      const face = writeFace({ ...readFace(user.face), picture: version });
      await env.DB.prepare("UPDATE users SET face = ? WHERE id = ?").bind(face, user.id).run();
      return json({ face }, { status: 201 });
    })

    .add("DELETE", "/v1/me/picture", async ({ request, env, ctx }) => {
      const user = await requireAccount(env, request, ctx);
      const face = writeFace({ ...readFace(user.face), picture: null });
      await Promise.all([env.FILES.delete(keyOf(user.id)), env.DB.prepare("UPDATE users SET face = ? WHERE id = ?").bind(face, user.id).run()]);
      return json({ face });
    })

    // Anyone signed in, guests too: whoever can see someone's name beside it.
    .add("GET", "/v1/pictures/:id/:version", async ({ request, env, ctx, params }) => {
      await requireUser(env, request, ctx);
      if (!PICTURE_VERSION.test(params.version)) throw new HttpError(404, "not_found", "No such photo");
      const object = await env.FILES.get(keyOf(params.id));
      if (!object) throw new HttpError(404, "not_found", "No such photo");
      // An old address gets the photo there is now: it only ever asks for a newer one.
      return new Response(object.body, {
        headers: {
          "Content-Type": object.httpMetadata?.contentType ?? "image/webp",
          "Content-Length": String(object.size),
          ETag: object.httpEtag,
          "Cache-Control": "private, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
          "Cross-Origin-Resource-Policy": "same-site",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        },
      });
    });
}

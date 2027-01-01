import { getStore } from "@netlify/blobs";

const STORE_NAME = "bels-banners";
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif)$/i;

function isAllowedSourceUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return false;
    return (
      (u.hostname === "zapier.com" && u.pathname.startsWith("/engine/hydrate/")) ||
      u.hostname === "drive.google.com" ||
      u.hostname.endsWith(".googleusercontent.com")
    );
  } catch {
    return false;
  }
}

function inferImageContentType(headerType, title, mimeType) {
  if (headerType && headerType.startsWith("image/")) {
    return headerType.split(";")[0].trim();
  }
  if (mimeType && mimeType.startsWith("image/")) {
    return mimeType.split(";")[0].trim();
  }
  const lower = String(title || "").toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".avif")) return "image/avif";
  return "image/jpeg";
}

function formatCaption(rawCaption, rawDescription, rawTitle) {
  const preferred = String(rawCaption || rawDescription || "").trim();
  if (preferred) return preferred;
  const cleaned = String(rawTitle || "")
    .replace(/\.[^/.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "Custom hand-painted party banner by @bels_banners";
}

function isSecretAuthorized(req, body) {
  const configuredSecret = Netlify.env.get("BELS_BANNERS_WEBHOOK_SECRET");
  if (!configuredSecret) return false;
  const provided =
    req.headers.get("x-webhook-secret") ||
    (body && typeof body.secret === "string" ? body.secret : "");
  return Boolean(provided && provided === configuredSecret);
}

export default async (req) => {
  if (req.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const store = getStore(STORE_NAME);
  const action = body?.action || "upsert_post";

  if (action === "update_profile") {
    if (!isSecretAuthorized(req, body)) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const existing = (await store.get("profile_override", { type: "json" })) || {};
    const next = { ...existing };
    if (typeof body.followers_count === "number") next.followers_count = body.followers_count;
    if (typeof body.follows_count === "number") next.follows_count = body.follows_count;
    if (typeof body.biography === "string") next.biography = body.biography;
    await store.setJSON("profile_override", next);
    return Response.json({ ok: true, profile_override: next });
  }

  if (action === "delete_post") {
    if (!isSecretAuthorized(req, body)) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const targetId = String(body?.id || "").trim();
    if (!/^[A-Za-z0-9_-]{4,128}$/.test(targetId)) {
      return Response.json({ error: "Invalid post id" }, { status: 400 });
    }
    const currentPosts = (await store.get("posts", { type: "json" })) || [];
    const filtered = currentPosts.filter((p) => p.id !== targetId);
    await store.setJSON("posts", filtered);
    await store.delete(`media/${targetId}`);
    return Response.json({ ok: true, deleted: targetId, totalPosts: filtered.length });
  }

  const rawId = String(body?.id || "").trim();
  const safeId = rawId.replace(/[^A-Za-z0-9_-]/g, "");
  if (!safeId || safeId.length < 4 || safeId.length > 128) {
    return Response.json({ error: "Missing or invalid file id" }, { status: 400 });
  }

  const title = String(body?.title || "").trim();
  const mimeType = String(body?.mimeType || "").trim();
  const isImage =
    /^image\//i.test(mimeType) || ALLOWED_IMAGE_EXT.test(title);

  if (!isImage) {
    return Response.json({
      ok: true,
      skipped: true,
      reason: "Skipped non-image Drive file",
      title,
      mimeType
    });
  }

  const fileUrl = String(body?.fileUrl || "").trim();
  if (!isAllowedSourceUrl(fileUrl)) {
    return Response.json(
      { error: "fileUrl must be a valid Zapier or Google Drive HTTPS download URL" },
      { status: 400 }
    );
  }

  let imgRes;
  try {
    imgRes = await fetch(fileUrl, { redirect: "follow" });
  } catch (err) {
    return Response.json(
      { error: `Failed to fetch source image: ${err instanceof Error ? err.message : "network error"}` },
      { status: 502 }
    );
  }

  if (!imgRes.ok) {
    return Response.json(
      { error: `Source image returned HTTP ${imgRes.status}` },
      { status: 502 }
    );
  }

  const rawHeaderType = (imgRes.headers.get("content-type") || "").toLowerCase();
  if (rawHeaderType.includes("text/html")) {
    return Response.json(
      { error: "Source URL returned HTML instead of an image (check file sharing or hydration URL)" },
      { status: 400 }
    );
  }

  const buffer = await imgRes.arrayBuffer();
  if (!buffer.byteLength || buffer.byteLength > MAX_IMAGE_BYTES) {
    return Response.json(
      { error: "Image is empty or exceeds 10 MB limit" },
      { status: 400 }
    );
  }

  const contentType = inferImageContentType(rawHeaderType, title, mimeType);
  await store.set(`media/${safeId}`, buffer, {
    metadata: { contentType, title }
  });

  const mediaEndpoint = `/api/bels-banners-media?id=${encodeURIComponent(safeId)}`;
  const caption = formatCaption(body?.caption, body?.description, title);
  const timestamp = body?.createdAt || new Date().toISOString();

  const existingPosts = (await store.get("posts", { type: "json" })) || [];
  const nextPost = {
    id: safeId,
    title,
    caption,
    media_type: "IMAGE",
    display_image: mediaEndpoint,
    media_url: mediaEndpoint,
    permalink: "https://www.instagram.com/bels_banners/",
    timestamp,
    source: "google_drive_zapier"
  };

  const merged = [nextPost, ...existingPosts.filter((p) => p.id !== safeId)]
    .sort((a, b) => Date.parse(b.timestamp || 0) - Date.parse(a.timestamp || 0))
    .slice(0, 100);

  await store.setJSON("posts", merged);

  return Response.json({
    ok: true,
    id: safeId,
    caption,
    mediaUrl: mediaEndpoint,
    totalPosts: merged.length
  });
};

export const config = {
  path: "/api/bels-banners-webhook"
};

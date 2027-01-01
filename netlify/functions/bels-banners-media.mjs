import { getStore } from "@netlify/blobs";

const STORE_NAME = "bels-banners";
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

async function fetchDriveImage(fileId) {
  const candidates = [
    `https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}=w1400`,
    `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`
  ];

  for (const url of candidates) {
    try {
      const res = await fetch(url, { redirect: "follow" });
      if (!res.ok) continue;
      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      if (!contentType.startsWith("image/")) continue;
      const buffer = await res.arrayBuffer();
      if (!buffer.byteLength || buffer.byteLength > MAX_IMAGE_BYTES) continue;
      return {
        buffer,
        contentType: contentType.split(";")[0].trim()
      };
    } catch {
      // Try next candidate
    }
  }
  return null;
}

export default async (req) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405 });
  }

  const url = new URL(req.url);
  const rawId = String(url.searchParams.get("id") || "").trim();
  const safeId = rawId.replace(/[^A-Za-z0-9_-]/g, "");

  if (!safeId || safeId !== rawId || safeId.length < 4) {
    return new Response("Invalid media id", { status: 400 });
  }

  const store = getStore(STORE_NAME);
  const entry = await store.getWithMetadata(`media/${safeId}`, { type: "arrayBuffer" });

  if (entry !== null) {
    const contentType = entry.metadata?.contentType || "image/jpeg";
    return new Response(entry.data, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=31536000, immutable"
      }
    });
  }

  const fetched = await fetchDriveImage(safeId);
  if (!fetched) {
    return new Response("Image not found", { status: 404 });
  }

  await store.set(`media/${safeId}`, fetched.buffer, {
    metadata: { contentType: fetched.contentType }
  });

  return new Response(fetched.buffer, {
    status: 200,
    headers: {
      "Content-Type": fetched.contentType,
      "Cache-Control": "public, max-age=31536000, immutable"
    }
  });
};

export const config = {
  path: "/api/bels-banners-media"
};

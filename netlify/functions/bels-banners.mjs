import { getStore } from "@netlify/blobs";

const STORE_NAME = "bels-banners";
const DRIVE_ROOT_FOLDER_ID = "1F5BTneUMkcaDxYX-o40mR457Ds8_WPNB";
const DRIVE_FEED_FILE_ID = "1BIBtZD_ToizoOW9MMtWVMR3B0t-JzRbA";
const HOW_TO_ORDER_FOLDER_ID = "1oARsvk4KvEiUqrCAL5CGRAC1QgGr0eWJ";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|avif|heic|heif)$/i;
const NON_IMAGE_EXT_RE = /\.(mov|mp4|m4v|avi|webm|pdf|docx?|xlsx?|pptx?|txt|json|csv|zip|gdoc|gsheet|gslides)$/i;
const MAX_DEPTH = 4;

const FALLBACK_PROFILE = {
  username: "bels_banners",
  name: "Bel's Banners",
  biography:
    "Custom hand-painted paper party banners\nEvent photo backdrops for birthdays, grad, Greek life & celebrations\nOrlando, FL • DM @bels_banners or email to order",
  followers_count: 124,
  follows_count: 176,
  media_count: 12,
  profile_picture_url: "https://res.cloudinary.com/t3yg3sr4/image/upload/f_auto,q_auto,w_320/v1798688306/Bels_Banners_Logo.png",
  instagram_url: "https://www.instagram.com/bels_banners/"
};

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: "application/json" }, redirect: "follow" });
  const data = await res.json();
  if (!res.ok || data.error) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function isImageFile(mimeType, name) {
  const mime = String(mimeType || "").toLowerCase();
  const title = String(name || "").trim();
  if (mime.startsWith("image/")) return true;
  if (NON_IMAGE_EXT_RE.test(title)) return false;
  return IMAGE_EXT_RE.test(title);
}

function isHowToOrderFolder(item) {
  if (item?.id === HOW_TO_ORDER_FOLDER_ID) return true;
  return /^how\s+to\s+order/i.test(String(item?.name || "").trim());
}

function shouldSkipItem(item) {
  const id = String(item?.id || "").trim();
  const name = String(item?.name || "").trim();
  if (!id || id === DRIVE_FEED_FILE_ID) return true;
  if (name.startsWith(".") || name.startsWith("_")) return true;
  return false;
}

function formatCaption(description, name) {
  const desc = String(description || "").trim();
  if (desc) return desc;
  const cleaned = String(name || "")
    .replace(/\.[^/.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "Custom hand-painted party banner by @bels_banners";
}

function inferCategoryFromName(title, caption) {
  const text = `${title} ${caption}`.toLowerCase();
  if (/(holiday|christmas|xmas|halloween|halloweekend|valentine|easter|thanksgiving|new year|4th of july|spooky)/i.test(text)) {
    return "Holiday Banners";
  }
  if (/(grad|graduation|senior|alumni|class of)/i.test(text)) {
    return "Grad Banners";
  }
  if (/(birthday|bday|21st|22nd)/i.test(text)) {
    return "Birthday Banners";
  }
  if (/(big\s*little|spoils|sorority|bid\s*day|greek|philanthrop|charity|fundrais)/i.test(text)) {
    return "Sorority";
  }
  if (/(engage|bridal|bachelorette|wedding|shower)/i.test(text)) {
    return "Engagement & Events";
  }
  if (/(game\s*day|tailgate|football|gameday)/i.test(text)) {
    return "Game Day";
  }
  return null;
}

function sortByNameNumeric(items) {
  return [...items].sort((a, b) =>
    String(a?.name || "").localeCompare(String(b?.name || ""), undefined, {
      numeric: true,
      sensitivity: "base"
    })
  );
}

function parseTimestamp(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (/^[A-Za-z]{3,9}\s+\d{1,2}$/.test(s)) {
    const now = new Date();
    const year = now.getUTCFullYear();
    let ms = Date.parse(`${s}, ${year} 12:00:00 UTC`);
    if (Number.isFinite(ms)) {
      // Handle dates like "Dec 6" shown without a year in January
      if (ms > now.getTime() + 86400000) {
        ms = Date.parse(`${s}, ${year - 1} 12:00:00 UTC`);
      }
      return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
    }
  }
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function toMediaUrl(id) {
  return `/api/bels-banners-media?id=${encodeURIComponent(id)}`;
}

async function listFolderViaApi(folderId, apiKey) {
  const all = [];
  let pageToken = "";
  let pages = 0;

  while (pages < 10) {
    const q = `'${folderId}' in parents and trashed = false`;
    const params = new URLSearchParams({
      q,
      pageSize: "100",
      fields: "nextPageToken,files(id,name,description,mimeType,createdTime,modifiedTime)",
      key: apiKey
    });
    if (pageToken) params.set("pageToken", pageToken);

    const data = await fetchJson(`https://www.googleapis.com/drive/v3/files?${params.toString()}`);
    if (Array.isArray(data.files)) {
      all.push(
        ...data.files.map((f) => ({
          id: f.id,
          name: f.name || "",
          description: f.description || "",
          mimeType: f.mimeType || "",
          createdTime: parseTimestamp(f.createdTime || f.modifiedTime)
        }))
      );
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
    pages += 1;
  }

  return all;
}

function parseEmbeddedFolderHtml(html) {
  const items = [];
  const blocks = String(html || "").split(/<div[^>]*\bid="entry-/i).slice(1);

  for (const rawBlock of blocks) {
    const idMatch = rawBlock.match(/^([A-Za-z0-9_-]+)"/);
    if (!idMatch) continue;
    const id = idMatch[1];

    const hrefMatch = rawBlock.match(/<a[^>]+href="([^"]+)"/i);
    const href = hrefMatch ? decodeHtmlEntities(hrefMatch[1]) : "";

    const titleMatch = rawBlock.match(/class="flip-entry-title"[^>]*>([\s\S]*?)<\/div>/i);
    const name = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, "")).trim() : "";

    const modMatch = rawBlock.match(/class="flip-entry-last-modified"[^>]*>([\s\S]*?)<\/div>/i);
    const modRaw = modMatch ? decodeHtmlEntities(modMatch[1].replace(/<[^>]+>/g, "")).trim() : "";

    const isFolder =
      /\/drive\/folders\//i.test(href) ||
      /\/folders\//i.test(href) ||
      /application\/vnd\.google-apps\.folder/i.test(rawBlock);

    if (isFolder) {
      items.push({
        id,
        name,
        description: "",
        mimeType: FOLDER_MIME,
        createdTime: parseTimestamp(modRaw)
      });
      continue;
    }

    const thumbAltMatch = rawBlock.match(/class="flip-entry-thumb"[^>]*>[\s\S]*?<img[^>]+alt="([^"]*)"/i);
    const thumbAlt = thumbAltMatch ? decodeHtmlEntities(thumbAltMatch[1]).trim() : "";
    const altLower = thumbAlt.toLowerCase();

    if (/(video|quicktime|audio|pdf|document|spreadsheet|presentation|archive|zip|json|text)/i.test(altLower)) {
      continue;
    }

    const typeMatch = rawBlock.match(/\/type\/(image|video|audio|application|text)\/([a-z0-9.+-]+)/i);
    let detectedMime = typeMatch ? `${typeMatch[1].toLowerCase()}/${typeMatch[2].toLowerCase()}` : "";
    if (!detectedMime && altLower.includes("image")) {
      if (altLower.includes("png")) detectedMime = "image/png";
      else if (altLower.includes("heic") || altLower.includes("heif")) detectedMime = "image/heic";
      else if (altLower.includes("webp")) detectedMime = "image/webp";
      else if (altLower.includes("gif")) detectedMime = "image/gif";
      else detectedMime = "image/jpeg";
    }

    if (detectedMime && !detectedMime.startsWith("image/")) continue;
    if (NON_IMAGE_EXT_RE.test(name)) continue;

    const looksLikeImage =
      detectedMime.startsWith("image/") ||
      IMAGE_EXT_RE.test(name) ||
      /class="flip-entry-thumb"/i.test(rawBlock);

    if (!looksLikeImage) continue;

    items.push({
      id,
      name,
      description: "",
      mimeType: detectedMime || "image/jpeg",
      createdTime: parseTimestamp(modRaw)
    });
  }

  return items;
}

async function listFolderViaPublicView(folderId) {
  const url = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`;
  const res = await fetch(url, {
    redirect: "follow",
    headers: {
      Accept: "text/html,application/xhtml+xml",
      "User-Agent": "Mozilla/5.0 (compatible; BelsBannersSync/1.0)"
    }
  });
  if (!res.ok) {
    throw new Error(`Public Drive folder view returned HTTP ${res.status} for ${folderId}`);
  }
  const html = await res.text();
  if (/accounts\.google\.com\/ServiceLogin|Sign in to your Google Account/i.test(html)) {
    throw new Error("Google Drive folder is not publicly shared (set to Anyone with the link - Viewer)");
  }
  return parseEmbeddedFolderHtml(html);
}

async function collectDriveHierarchy(rootFolderId, listChildren) {
  const collected = [];
  const orderSlides = [];

  async function walkFolder(folderId, folderMeta, depth, topCategory) {
    if (depth > MAX_DEPTH) return;
    const rawChildren = await listChildren(folderId);
    const children = rawChildren.filter((c) => !shouldSkipItem(c));

    const childFolders = sortByNameNumeric(
      children.filter((c) => c.mimeType === FOLDER_MIME)
    );
    const childImages = sortByNameNumeric(
      children.filter((c) => isImageFile(c.mimeType, c.name))
    );

    if (depth === 0) {
      for (const file of childImages) {
        const caption = formatCaption(file.description, file.name);
        collected.push({
          id: file.id,
          title: file.name,
          caption,
          category: inferCategoryFromName(file.name, caption),
          media_type: "IMAGE",
          display_image: toMediaUrl(file.id),
          media_url: toMediaUrl(file.id),
          images: [toMediaUrl(file.id)],
          permalink: FALLBACK_PROFILE.instagram_url,
          timestamp: file.createdTime,
          source: "google_drive"
        });
      }

      await Promise.all(
        childFolders.map(async (sub) => {
          if (isHowToOrderFolder(sub)) {
            const subChildren = (await listChildren(sub.id)).filter((c) => !shouldSkipItem(c));
            const slides = sortByNameNumeric(
              subChildren.filter((c) => isImageFile(c.mimeType, c.name))
            );
            for (const slide of slides) {
              orderSlides.push({
                id: slide.id,
                title: slide.name,
                caption: formatCaption(slide.description, slide.name),
                image: toMediaUrl(slide.id)
              });
            }
            return;
          }
          await walkFolder(sub.id, sub, 1, String(sub.name || "").trim() || null);
        })
      );
      return;
    }

    if (childImages.length > 0 && folderMeta?.id) {
      const folderName = String(folderMeta.name || "").trim();
      const firstPhotoDesc = String(childImages[0]?.description || "").trim();
      const caption = formatCaption(firstPhotoDesc || folderMeta.description, folderName);
      const imageUrls = childImages.map((img) => toMediaUrl(img.id));
      const category = depth >= 2 ? topCategory : inferCategoryFromName(folderName, caption);

      collected.push({
        id: folderMeta.id,
        title: folderName,
        caption,
        category: category || null,
        media_type: imageUrls.length > 1 ? "CAROUSEL_ALBUM" : "IMAGE",
        display_image: imageUrls[0],
        media_url: imageUrls[0],
        images: imageUrls,
        permalink: FALLBACK_PROFILE.instagram_url,
        timestamp: folderMeta.createdTime || childImages[0]?.createdTime || null,
        source: "google_drive"
      });
    }

    if (childFolders.length > 0) {
      await Promise.all(
        childFolders.map((sub) => walkFolder(sub.id, sub, depth + 1, topCategory))
      );
    }
  }

  await walkFolder(rootFolderId, null, 0, null);

  collected.sort((a, b) => {
    const ta = Date.parse(a.timestamp || 0) || 0;
    const tb = Date.parse(b.timestamp || 0) || 0;
    if (tb !== ta) return tb - ta;
    return String(a.title || "").localeCompare(String(b.title || ""), undefined, {
      numeric: true,
      sensitivity: "base"
    });
  });

  return { posts: collected, howToOrder: orderSlides };
}

function normalizeDrivePosts(data) {
  const rawPosts = Array.isArray(data?.posts) ? data.posts : [];

  return rawPosts
    .filter((p) => p && typeof p.id === "string" && p.id.length > 0)
    .map((p) => {
      const rawImages =
        Array.isArray(p.images) && p.images.length > 0
          ? p.images
          : [{ id: p.id, title: p.title || "" }];

      const imageUrls = rawImages
        .filter((img) => img && typeof img.id === "string" && img.id.length > 0)
        .map((img) => toMediaUrl(img.id));

      if (imageUrls.length === 0) return null;

      return {
        id: p.id,
        title: p.title || "",
        caption: p.caption || "Custom hand-painted party banner by @bels_banners",
        category: p.category || null,
        media_type: imageUrls.length > 1 ? "CAROUSEL_ALBUM" : "IMAGE",
        display_image: imageUrls[0],
        media_url: imageUrls[0],
        images: imageUrls,
        permalink: FALLBACK_PROFILE.instagram_url,
        timestamp: p.createdAt || null,
        source: "google_drive_zapier"
      };
    })
    .filter(Boolean);
}

function normalizeHowToOrder(data) {
  const rawSlides = Array.isArray(data?.howToOrder) ? data.howToOrder : [];
  return rawSlides
    .filter((s) => s && typeof s.id === "string" && s.id.length > 0)
    .map((s) => ({
      id: s.id,
      title: s.title || "",
      caption: s.caption || "How to Order Your Banner",
      image: toMediaUrl(s.id)
    }));
}

function extractCategories(posts) {
  const seen = new Set();
  const categories = [];
  for (const post of posts) {
    const cat = String(post.category || "").trim();
    if (cat && !seen.has(cat)) {
      seen.add(cat);
      categories.push(cat);
    }
  }
  return categories.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

async function fetchDirectDriveFolders() {
  const rootFolderId = Netlify.env.get("GOOGLE_DRIVE_FOLDER_ID") || DRIVE_ROOT_FOLDER_ID;
  const apiKey = Netlify.env.get("GOOGLE_DRIVE_API_KEY");

  if (apiKey) {
    const result = await collectDriveHierarchy(rootFolderId, (id) => listFolderViaApi(id, apiKey));
    if (result.posts.length > 0 || result.howToOrder.length > 0) {
      return { ...result, source: "google_drive_api", rootFolderId };
    }
  }

  const publicResult = await collectDriveHierarchy(rootFolderId, listFolderViaPublicView);
  if (publicResult.posts.length > 0 || publicResult.howToOrder.length > 0) {
    return { ...publicResult, source: "google_drive_folder", rootFolderId };
  }

  return null;
}

async function fetchDriveFeed() {
  const feedId = Netlify.env.get("DRIVE_FEED_FILE_ID") || DRIVE_FEED_FILE_ID;
  const feedUrl = `https://drive.google.com/uc?id=${encodeURIComponent(feedId)}&export=download`;
  const data = await fetchJson(feedUrl);
  return {
    posts: normalizeDrivePosts(data),
    howToOrder: normalizeHowToOrder(data)
  };
}

async function fetchLiveInstagramFeed(token, userId) {
  const base =
    Netlify.env.get("INSTAGRAM_GRAPH_BASE") || "https://graph.instagram.com/v21.0";
  const target = userId || "me";

  const profileFields = [
    "id",
    "username",
    "name",
    "biography",
    "followers_count",
    "follows_count",
    "media_count",
    "profile_picture_url"
  ].join(",");

  const profileUrl = `${base}/${encodeURIComponent(target)}?fields=${profileFields}&access_token=${encodeURIComponent(token)}`;
  const profile = await fetchJson(profileUrl);

  const mediaFields = [
    "id",
    "caption",
    "media_type",
    "media_url",
    "thumbnail_url",
    "permalink",
    "timestamp",
    "like_count",
    "comments_count"
  ].join(",");

  let nextUrl = `${base}/${encodeURIComponent(target)}/media?fields=${mediaFields}&limit=50&access_token=${encodeURIComponent(token)}`;
  const posts = [];
  let pageCount = 0;

  while (nextUrl && pageCount < 6) {
    const page = await fetchJson(nextUrl);
    if (Array.isArray(page.data)) {
      for (const item of page.data) {
        const displayImage =
          item.media_type === "VIDEO"
            ? item.thumbnail_url || item.media_url
            : item.media_url;
        if (!displayImage) continue;

        posts.push({
          id: item.id,
          caption: item.caption || "",
          media_type: item.media_type || "IMAGE",
          media_url: item.media_url || displayImage,
          display_image: displayImage,
          permalink: item.permalink || FALLBACK_PROFILE.instagram_url,
          timestamp: item.timestamp || null,
          like_count: typeof item.like_count === "number" ? item.like_count : null,
          comments_count:
            typeof item.comments_count === "number" ? item.comments_count : null
        });
      }
    }
    nextUrl = page?.paging?.next || null;
    pageCount += 1;
  }

  return {
    configured: true,
    source: "instagram_graph_api",
    synced_at: new Date().toISOString(),
    profile: {
      username: profile.username || FALLBACK_PROFILE.username,
      name: profile.name || FALLBACK_PROFILE.name,
      biography: profile.biography || FALLBACK_PROFILE.biography,
      followers_count:
        typeof profile.followers_count === "number"
          ? profile.followers_count
          : FALLBACK_PROFILE.followers_count,
      follows_count:
        typeof profile.follows_count === "number"
          ? profile.follows_count
          : FALLBACK_PROFILE.follows_count,
      media_count:
        typeof profile.media_count === "number"
          ? profile.media_count
          : posts.length,
      profile_picture_url:
        profile.profile_picture_url || FALLBACK_PROFILE.profile_picture_url,
      instagram_url: `https://www.instagram.com/${profile.username || FALLBACK_PROFILE.username}/`
    },
    posts
  };
}

function buildDriveResponse(posts, howToOrder, source, profileOverride, extra = {}) {
  const categories = extractCategories(posts);
  return Response.json(
    {
      configured: true,
      source,
      drive_root_folder_id: DRIVE_ROOT_FOLDER_ID,
      synced_at: new Date().toISOString(),
      profile: {
        ...FALLBACK_PROFILE,
        ...(profileOverride || {}),
        media_count: posts.length
      },
      categories,
      howToOrder,
      posts,
      ...extra
    },
    {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Netlify-CDN-Cache-Control": "public, max-age=60, stale-while-revalidate=300"
      }
    }
  );
}

export default async (req) => {
  if (req.method !== "GET") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  let profileOverride = null;
  let store = null;
  try {
    store = getStore(STORE_NAME);
    profileOverride = await store.get("profile_override", { type: "json" });
  } catch {
    store = null;
  }

  // 1. Read live nested Google Drive folder directly (Category -> Post -> Photos)
  let directError = null;
  try {
    const direct = await fetchDirectDriveFolders();
    if (direct && (direct.posts.length > 0 || direct.howToOrder.length > 0)) {
      if (store) {
        await store.setJSON("posts", direct.posts).catch(() => {});
        await store.setJSON("how_to_order", direct.howToOrder).catch(() => {});
      }
      return buildDriveResponse(
        direct.posts,
        direct.howToOrder,
        direct.source,
        profileOverride
      );
    }
  } catch (err) {
    directError = err instanceof Error ? err.message : "Direct Drive folder sync failed";
  }

  // 2. Fallback to existing Drive feed JSON snapshot (keeps site live while folder sharing is pending)
  try {
    const { posts: drivePosts, howToOrder } = await fetchDriveFeed();
    if (drivePosts.length > 0 || howToOrder.length > 0) {
      if (store) {
        await store.setJSON("posts", drivePosts).catch(() => {});
        await store.setJSON("how_to_order", howToOrder).catch(() => {});
      }
      return buildDriveResponse(
        drivePosts,
        howToOrder,
        "google_drive_zapier",
        profileOverride,
        directError ? { direct_sync_note: directError } : {}
      );
    }
  } catch {
    // Fall back to cached Netlify Blobs posts if Drive is briefly unreachable
  }

  // 3. Fallback to cached Blobs posts (only if non-empty)
  if (store) {
    try {
      const [blobPosts, blobHowToOrder] = await Promise.all([
        store.get("posts", { type: "json" }),
        store.get("how_to_order", { type: "json" })
      ]);
      if (Array.isArray(blobPosts) && blobPosts.length > 0) {
        return buildDriveResponse(
          blobPosts,
          Array.isArray(blobHowToOrder) ? blobHowToOrder : [],
          "netlify_blobs_cache",
          profileOverride,
          directError ? { direct_sync_note: directError } : {}
        );
      }
    } catch {
      // Ignore Blobs read errors
    }
  }

  const token = Netlify.env.get("INSTAGRAM_ACCESS_TOKEN");
  const userId = Netlify.env.get("INSTAGRAM_USER_ID");

  if (!token) {
    return Response.json(
      {
        configured: false,
        source: "verified_profile_snapshot",
        drive_root_folder_id: DRIVE_ROOT_FOLDER_ID,
        ...(directError ? { direct_sync_note: directError } : {}),
        profile: { ...FALLBACK_PROFILE, ...(profileOverride || {}) },
        howToOrder: [],
        posts: []
      },
      {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Netlify-CDN-Cache-Control": "public, max-age=30, stale-while-revalidate=120"
        }
      }
    );
  }

  try {
    const payload = await fetchLiveInstagramFeed(token, userId);
    return Response.json(payload, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Netlify-CDN-Cache-Control":
          "public, durable, max-age=300, stale-while-revalidate=900"
      }
    });
  } catch (err) {
    return Response.json(
      {
        configured: false,
        source: "fallback_after_api_error",
        error: err instanceof Error ? err.message : "Failed to sync Instagram feed",
        profile: FALLBACK_PROFILE,
        howToOrder: [],
        posts: []
      },
      {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Netlify-CDN-Cache-Control": "public, max-age=60"
        }
      }
    );
  }
};

export const config = {
  path: "/api/bels-banners"
};

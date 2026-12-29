// ==UserScript==
// @name         hcker.news
// @namespace    hcker.news/userscripts
// @version      2.0
// @description  Redirect news.ycombinator.com to hcker.news (item links open the whole thread via ?item=) and seed hcker.news settings: Classic layout, default font, Timeline Top 200, sort by comments descending, min votes/comments 50/50, tightest spacing, hidden hide/slop/reply, no unread highlight, no sticky comments, no minimap, Light / Material Dark palettes.
// @match        https://news.ycombinator.com/*
// @match        https://www.news.ycombinator.com/*
// @match        https://hcker.news/*
// @run-at       document-start
// @noframes
// @grant        none
// ==/UserScript==

(() => {
  "use strict";

  const HCKER_ORIGIN = "https://hcker.news";
  const SETTINGS_KEY = "hckernews_settings";
  const POSITIVE_INT_RE = /^[1-9]\d*$/;
  const HASH_ID_RE = /^#c?([1-9]\d*)$/i;
  const ITEM_PATHS = new Set(["/item", "/context"]);
  const GOTO_PATHS = new Set(["/item", "/context", "/reply"]);

  // Keys hcker.news validates in hckernews_settings; missing keys are filled once.
  // Slugs: fontFamily "classic" is Classic (Verdana), layout "classic" is Classic style, sortOrder "descendants" is Comments (descending).
  const DEFAULT_SETTINGS = {
    layout: "classic",
    fontFamily: "classic",
    viewMode: "timeline",
    timelineFilter: "top200",
    sortOrder: "descendants",
    minVotes: 50,
    minComments: 50,
    storySpacing: 2,
    commentSpacing: 3,
    enableStickyComments: false,
    enableCommentMinimap: false,
    showCommentUnreadIndicators: false,
    showUnreadIndicator: false,
    theme: "system",
    commentElementLayout: {
      meta: ["averageKarma", "time", "jumpControls"],
      actions: ["vote", "favorite", "flag"],
      overflow: [],
      hidden: ["reply", "slopReport"]
    },
    storyElementLayouts: {
      classic: {
        showUpvote: true,
        direct: ["score", "author", "time", "flag", "favorite", "comments"],
        overflow: ["follow"],
        hidden: ["hide", "slopReport"]
      },
      hckr: {
        showUpvote: true,
        direct: [],
        overflow: ["flag", "favorite", "follow"],
        hidden: ["hide", "slopReport"]
      }
    }
  };

  // Re-applied on every load so OS light -> Light, OS dark -> Material Dark.
  const ENFORCED_SETTINGS = {
    lightTheme: "light",
    darkTheme: "material-dark"
  };

  const host = location.hostname;
  const path = location.pathname.replace(/\/+$/, "") || "/";
  const search = new URLSearchParams(location.search);

  // news.ycombinator.com -> hcker.news (synchronous; hcker.news/?item= resolves comments).
  if (host === "news.ycombinator.com" || host === "www.news.ycombinator.com") {
    const id = itemTarget(path, search, location.hash);
    location.replace(id ? `${HCKER_ORIGIN}/?item=${id}` : `${HCKER_ORIGIN}/`);
    return;
  }

  if (host !== "hcker.news") {
    return;
  }

  // hcker.news/item?id= returns HTTP 404 HTML, so navigate instead of replaceState.
  if (ITEM_PATHS.has(path)) {
    const id = itemTarget(path, search, location.hash);
    if (id) {
      location.replace(`${HCKER_ORIGIN}/?item=${id}`);
      return;
    }
  }

  seedSettings();

  function itemTarget(pathname, params, hash) {
    if (ITEM_PATHS.has(pathname)) {
      const id = toId(params.get("id"));
      if (id) {
        return idFromHash(hash) ?? id;
      }
    }

    return idFromGoto(params.get("goto"));
  }

  // Extracts the item/comment id from same-origin HN goto targets like "item?id=123#456".
  function idFromGoto(goto) {
    if (!goto) {
      return null;
    }

    let url;
    try {
      url = new URL(goto, location.origin);
    } catch {
      return null;
    }

    if (url.origin !== location.origin) {
      return null;
    }

    const gotoPath = url.pathname.replace(/\/+$/, "") || "/";
    if (!GOTO_PATHS.has(gotoPath)) {
      return null;
    }

    const id = toId(url.searchParams.get("id"));
    return id ? (idFromHash(url.hash) ?? id) : null;
  }

  function idFromHash(hash) {
    return HASH_ID_RE.exec(hash)?.[1] ?? null;
  }

  // Accepts strict base-10 positive integer strings only (rejects hex, scientific, spaces).
  function toId(value) {
    return value && POSITIVE_INT_RE.test(value) ? value : null;
  }

  // Seeds missing keys before hcker.news's initial boot script reads localStorage.
  function seedSettings() {
    let settings = {};
    try {
      const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        settings = parsed;
      }
    } catch {
      settings = {};
    }

    let changed = false;

    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      if (Object.hasOwn(settings, key)) {
        continue;
      }
      settings[key] = value;
      changed = true;
    }

    for (const [key, value] of Object.entries(ENFORCED_SETTINGS)) {
      if (settings[key] === value) {
        continue;
      }
      settings[key] = value;
      changed = true;
    }

    if (!changed) {
      return;
    }

    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Storage unavailable (private mode or quota); site uses its own defaults.
    }
  }
})();

// ==UserScript==
// @name         hcker.news
// @namespace    hcker.news/userscripts
// @version      2.0
// @description  Redirect news.ycombinator.com to hcker.news (item links open the whole thread via ?item=), force comments split view with the news feed on the left, normalize comments URLs (stripping ?cfull= and redundant filter/min_votes/min_comments), tighten UI density across feed and comments surfaces, and seed hcker.news settings: Classic layout, default font, Timeline Top 200, sort by comments descending, min votes/comments 50/50, tightest spacing, hidden hide/slop/reply, no unread highlight, no sticky comments, no minimap, Light / Material Dark palettes.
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
  const COMMENTS_DOCK_KEY = "comments:paneDock";
  const COMMENTS_FULLSCREEN_KEY = "comments:fullscreen";
  const COMMENTS_CENTER_KEY = "comments:center";
  const POSITIVE_INT_RE = /^[1-9]\d*$/;
  const HASH_ID_RE = /^#c?([1-9]\d*)$/i;
  const ITEM_PATHS = new Set(["/item", "/context"]);
  const GOTO_PATHS = new Set(["/item", "/context", "/reply"]);
  const REDUNDANT_COMMENT_PARAMS = ["filter", "min_votes", "min_comments"];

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
    showSlopLabels: false,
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
        direct: ["score", "author", "time", "comments"],
        overflow: [],
        hidden: ["flag", "favorite", "follow", "hide", "slopReport"]
      },
      hckr: {
        showUpvote: true,
        direct: [],
        overflow: [],
        hidden: ["flag", "favorite", "follow", "hide", "slopReport"]
      }
    }
  };

  // Re-applied on every load so OS light -> Light, OS dark -> Material Dark, and cruft stays hidden.
  const ENFORCED_SETTINGS = {
    lightTheme: "light",
    darkTheme: "material-dark",
    enableCommentMinimap: false,
    showSlopLabels: false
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

  installUrlNormalizer();
  seedSettings();
  enforceCommentsSplitView();
  injectCompactStyles();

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

    const enforcedLayouts = JSON.stringify(DEFAULT_SETTINGS.storyElementLayouts);
    if (JSON.stringify(settings.storyElementLayouts) !== enforcedLayouts) {
      settings.storyElementLayouts = DEFAULT_SETTINGS.storyElementLayouts;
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

  // Strips ?cfull= always, and strips redundant filter/min_votes/min_comments on comments/item URLs.
  // Saved localStorage filters stay active when those params are omitted.
  function normalizeCommentsUrl(rawUrl) {
    if (typeof rawUrl !== "string" && !(rawUrl instanceof URL)) {
      return rawUrl;
    }

    let url;
    try {
      url = new URL(String(rawUrl), location.href);
    } catch {
      return rawUrl;
    }

    if (url.origin !== location.origin) {
      return rawUrl;
    }

    let changed = false;
    if (url.searchParams.has("cfull")) {
      url.searchParams.delete("cfull");
      changed = true;
    }

    if (url.searchParams.has("comments") || url.searchParams.has("item")) {
      for (const param of REDUNDANT_COMMENT_PARAMS) {
        if (url.searchParams.has(param)) {
          url.searchParams.delete(param);
          changed = true;
        }
      }
    }

    return changed ? `${url.pathname}${url.search}${url.hash}` : rawUrl;
  }

  // Normalizes the initial URL before hcker.news boots and intercepts in-page History API updates.
  function installUrlNormalizer() {
    const rawPushState = history.pushState;
    const rawReplaceState = history.replaceState;

    const initialNormalized = normalizeCommentsUrl(location.href);
    if (initialNormalized !== location.href) {
      rawReplaceState.call(history, history.state, "", initialNormalized);
    }

    history.pushState = function pushState(state, title, url) {
      return rawPushState.call(this, state, title, url == null ? url : normalizeCommentsUrl(url));
    };

    history.replaceState = function replaceState(state, title, url) {
      return rawReplaceState.call(this, state, title, url == null ? url : normalizeCommentsUrl(url));
    };
  }

  // Docks comments on the right (news feed on the left) and clears fullscreen/centered flags.
  function enforceCommentsSplitView() {
    try {
      if (localStorage.getItem(COMMENTS_DOCK_KEY) !== "right") {
        localStorage.setItem(COMMENTS_DOCK_KEY, "right");
      }
      localStorage.removeItem(COMMENTS_FULLSCREEN_KEY);
      localStorage.removeItem(COMMENTS_CENTER_KEY);
    } catch {
      // Storage unavailable (private mode or quota); site uses its own defaults.
    }
  }

  // Tightens spacing, padding, chrome heights, and thread indentation beyond the tightest built-in steps.
  function injectCompactStyles() {
    const css = `
:root {
  --container-inline-padding: 6px !important;
  --site-header-sticky-offset: calc(34px + var(--safe-area-top, 0px)) !important;
  --settings-header-min-height: 30px !important;
  --settings-header-occupied-height: 30px !important;
  --settings-row-min-height: 28px !important;
  --settings-row-gap: 4px !important;
  --story-spacing-scale-factor: 0.72 !important;
  --story-compact-vertical-padding-base-val: 1.5px !important;
  --split-pane-edge-padding: 4px !important;
}

#container {
  padding-inline: 6px !important;
}

.feed-header {
  padding: 4px 4px 2px !important;
}

.story {
  gap: 3px !important;
  padding-block: 3px !important;
  padding-inline: 3px !important;
}

.story-title {
  line-height: 1.2 !important;
}

.story-meta {
  padding-top: 1px !important;
  line-height: 1.2 !important;
}

.comments-drawer {
  --comment-row-spacing-block-end: 0.22em !important;
  --comment-collapsed-row-spacing: 2px !important;
  --comment-meta-line-height: 1.15 !important;
  --comment-meta-pad-y: 2px !important;
  --comment-meta-gap: 5px !important;
  --comment-indent-step: 16px !important;
  --comment-rail-gap: 5px !important;
  --thread-gutter: 16px !important;
  --thread-gutter-half: 8px !important;
  --comments-minimap-width: 0px !important;
  --comments-scroller-bottom-reserve: 12px !important;
}

#whats-new-trigger,
#extension-link,
#header-tip-slot,
header#header .header-links > a[href="/feeds"],
header#header .header-links > a[href="/about"],
.thread-minimap,
.thread-minimap-resizer,
.comments-drawer__toolbar {
  display: none !important;
}

.comments-drawer__panel {
  padding-left: 8px !important;
  padding-right: 8px !important;
}

.comments-drawer__header {
  padding: calc(8px + var(--safe-area-top, 0px)) 8px 6px 8px !important;
  gap: 6px !important;
}

.comments-drawer--header-compact .comments-drawer__header {
  padding: calc(5px + var(--safe-area-top, 0px)) 8px 4px 8px !important;
  gap: 5px !important;
}

.comments-drawer__scroller {
  --thread-indent-step: 16px !important;
  padding-left: 8px !important;
  padding-right: 8px !important;
  padding-bottom: 12px !important;
}

.comments-drawer__sticky-layer {
  margin-left: 8px !important;
  margin-right: 8px !important;
}

.hn-comment-node {
  --comment-body-line-height: 1.32 !important;
  --comment-paragraph-spacing: 0.48em !important;
  --comment-summary-paragraph-spacing: 0.26em !important;
}
`;

    const attach = () => {
      if (document.getElementById("userscript-hcker-compact")) {
        return;
      }
      const style = document.createElement("style");
      style.id = "userscript-hcker-compact";
      style.textContent = css;
      (document.head || document.documentElement).appendChild(style);
    };

    if (document.documentElement) {
      attach();
    } else {
      document.addEventListener("DOMContentLoaded", attach, { once: true });
    }
  }
})();

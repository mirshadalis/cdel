(() => {
  let deleteMode = false;
  let isPurging = false;
  let abortPurge = false;

  const selectedHrefs = new Map();

  // --- Drag-to-Select (Paint) & Shift-Range State ---
  let isPainting = false;
  let didDragPaint = false;
  let suppressNextClick = false;
  let paintTargetState = true;
  let paintStartY = 0;
  let paintStartHref = null;
  let lastPaintIndex = -1;
  let lastClickedHref = null;

  // --- Theme Detection (ChatGPT theme first, OS theme fallback) ---
  const osDarkQuery = window.matchMedia("(prefers-color-scheme: dark)");

  function detectTheme() {
    const root = document.documentElement;
    const cls = root.classList;
    const bodyCls = document.body?.classList;
    const dataTheme = root.getAttribute("data-theme") || document.body?.getAttribute("data-theme");
    const inlineScheme = root.style.colorScheme;
    const computedScheme = getComputedStyle(root).colorScheme;

    if (
      cls.contains("dark") ||
      bodyCls?.contains("dark") ||
      dataTheme === "dark" ||
      inlineScheme === "dark" ||
      computedScheme === "dark"
    ) {
      return "dark";
    }

    if (
      cls.contains("light") ||
      bodyCls?.contains("light") ||
      dataTheme === "light" ||
      inlineScheme === "light" ||
      computedScheme === "light"
    ) {
      return "light";
    }

    return osDarkQuery.matches ? "dark" : "light";
  }

  function applyTheme() {
    if (!deleteMode) return;
    const theme = detectTheme();
    if (document.documentElement.getAttribute("data-cdel-theme") !== theme) {
      document.documentElement.setAttribute("data-cdel-theme", theme);
    }
  }

  const themeObserver = new MutationObserver(() => {
    if (deleteMode) applyTheme();
  });
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-theme"]
  });

  osDarkQuery.addEventListener("change", () => {
    if (deleteMode) applyTheme();
  });

  // --- Helpers ---
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function waitForElement(finderFn, timeout = 3000, interval = 100) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const el = finderFn();
      if (el) return el;
      await sleep(interval);
    }
    return null;
  }

  function findByText(root, selector, regex) {
    const elements = Array.from((root || document).querySelectorAll(selector));
    return elements.find((el) => regex.test(el.textContent.trim()));
  }

  function simulateClick(el) {
    if (!el) return;
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
    el.click();
  }

  function getChatItems() {
    return Array.from(document.querySelectorAll('nav a[href^="/c/"]'));
  }

  function getChatRow(chatEl) {
    return (
      chatEl.closest('[role="group"][data-sidebar-cycle-item]') ||
      chatEl.closest('[data-sidebar-archive-chatgpt-id]') ||
      chatEl.closest('[role="group"]') ||
      chatEl.closest("li") ||
      chatEl.parentElement
    );
  }

  function findChatByHref(href) {
    return getChatItems().find((el) => el.getAttribute("href") === href) || null;
  }

  function findChatFromTarget(target) {
    if (!target || typeof target.closest !== "function") return null;
    const direct = target.closest('nav a[href^="/c/"]');
    if (direct) return direct;
    const row = target.closest('[data-cdel-row="true"]');
    return row ? row.querySelector('a[href^="/c/"]') : null;
  }

  function setChatSelected(chatEl, shouldSelect) {
    const href = chatEl?.getAttribute("href");
    if (!href) return;
    if (shouldSelect) {
      selectedHrefs.set(href, chatEl.textContent.trim());
    } else {
      selectedHrefs.delete(href);
    }
  }

  function syncSidebarUI() {
    if (!deleteMode) return;

    getChatItems().forEach((chatEl) => {
      const href = chatEl.getAttribute("href");
      if (chatEl.getAttribute("data-cdel-item") !== "true") {
        chatEl.setAttribute("data-cdel-item", "true");
      }

      if (href && selectedHrefs.has(href)) {
        if (chatEl.getAttribute("data-cdel-selected") !== "true") {
          chatEl.setAttribute("data-cdel-selected", "true");
        }
      } else if (chatEl.hasAttribute("data-cdel-selected")) {
        chatEl.removeAttribute("data-cdel-selected");
      }

      const row = getChatRow(chatEl);
      if (row) {
        if (row.getAttribute("data-cdel-row") !== "true") {
          row.setAttribute("data-cdel-row", "true");
        }
        if (!row.querySelector(":scope > .cdel-open-pill")) {
          const pill = document.createElement("button");
          pill.type = "button";
          pill.className = "cdel-open-pill";
          pill.textContent = "Open";
          pill.title = "Open chat in this tab";
          row.appendChild(pill);
        }
      }
    });
  }

  function cleanupSidebarUI() {
    document
      .querySelectorAll('[data-cdel-item="true"]')
      .forEach((el) => el.removeAttribute("data-cdel-item"));
    document
      .querySelectorAll('[data-cdel-selected="true"]')
      .forEach((el) => el.removeAttribute("data-cdel-selected"));
    document
      .querySelectorAll('[data-cdel-row="true"]')
      .forEach((el) => el.removeAttribute("data-cdel-row"));
    document.querySelectorAll(".cdel-open-pill").forEach((el) => el.remove());
  }

  const observer = new MutationObserver(() => {
    if (deleteMode && !isPurging) syncSidebarUI();
  });
  observer.observe(document.body, { childList: true, subtree: true });

  // --- Delete 1 ChatGPT Conversation ---
  async function deleteChatGPTItem(chatEl) {
    const row = getChatRow(chatEl);
    if (!row) throw new Error("Row container not found");

    const menuBtn =
      row.querySelector('button[aria-label="Chat actions"]') ||
      row.querySelector('button[aria-haspopup="menu"]');

    if (!menuBtn) throw new Error("'Chat actions' button not found");
    simulateClick(menuBtn);

    const menuId = menuBtn.getAttribute("aria-controls");
    const deleteMenuItem = await waitForElement(() => {
      const menuRoot = menuId ? document.getElementById(menuId) : document;
      return (
        document.querySelector('[data-testid="delete-chat-menu-item"]') ||
        findByText(menuRoot || document, '[role="menuitem"], button', /^delete/i)
      );
    });
    if (!deleteMenuItem) throw new Error("'Delete' menu item not found");
    simulateClick(deleteMenuItem);

    const confirmBtn = await waitForElement(() =>
      document.querySelector('button[data-testid="delete-conversation-confirm-button"]') ||
      findByText(document, '[role="dialog"] button, [role="alertdialog"] button', /^delete/i)
    );
    if (!confirmBtn) throw new Error("Confirm Delete button not found");
    simulateClick(confirmBtn);

    const start = Date.now();
    while (document.body.contains(chatEl) && Date.now() - start < 2000) {
      await sleep(100);
    }
  }

  // --- Progress Bar & Live Countdown Helpers ---
  function updateProgress(processed, total, etaText = "", isDone = false) {
    const wrap = document.getElementById("cdel-progress-wrap");
    const countEl = document.getElementById("cdel-progress-count");
    const etaEl = document.getElementById("cdel-progress-eta");
    const fillEl = document.getElementById("cdel-progress-fill");
    if (!wrap || !fillEl) return;

    wrap.classList.add("visible");
    const pct = total > 0 ? Math.round((processed / total) * 100) : 0;

    countEl.textContent = `${processed} / ${total} (${pct}%)`;
    etaEl.textContent = etaText;
    fillEl.style.width = `${pct}%`;
    fillEl.classList.toggle("done", isDone);
  }

  function resetProgress() {
    const wrap = document.getElementById("cdel-progress-wrap");
    const fillEl = document.getElementById("cdel-progress-fill");
    if (wrap) wrap.classList.remove("visible");
    if (fillEl) {
      fillEl.style.width = "0%";
      fillEl.classList.remove("done");
    }
  }

  function formatCountdown(sec) {
    const s = Math.max(0, Math.ceil(sec));
    const mins = Math.floor(s / 60);
    const rem = s % 60;
    return `${mins}:${String(rem).padStart(2, "0")}`;
  }

  // --- Sequential Rate-Limited Queue ---
  async function runPurgeQueue() {
    const queue = Array.from(selectedHrefs.entries());
    if (queue.length === 0) return;

    isPurging = true;
    abortPurge = false;
    updateToolbarUI();

    const total = queue.length;
    const BASE_COOLDOWN = 1500;
    const AVG_JITTER = 300;
    const AVG_COOLDOWN = BASE_COOLDOWN + AVG_JITTER;

    let avgDeleteMs = 650;
    let deleted = 0;
    let failed = 0;
    let processed = 0;

    let currentIndex = 0;
    let phase = "deleting";
    let phaseStartedAt = Date.now();
    let cooldownEndAt = 0;
    let lastShownSec = Infinity;

    function computeRemainingSec() {
      const now = Date.now();
      let ms = 0;
      const futureItems = Math.max(0, total - 1 - currentIndex);

      if (phase === "deleting") {
        const currentDeleteLeft = Math.max(150, avgDeleteMs - (now - phaseStartedAt));
        ms = currentDeleteLeft + futureItems * avgDeleteMs + futureItems * AVG_COOLDOWN;
      } else {
        const currentCooldownLeft = Math.max(0, cooldownEndAt - now);
        const futureCooldowns = Math.max(0, futureItems - 1) * AVG_COOLDOWN;
        ms = currentCooldownLeft + futureItems * avgDeleteMs + futureCooldowns;
      }

      const rawSec = Math.max(0, Math.ceil(ms / 1000));
      if (rawSec <= lastShownSec || rawSec > lastShownSec + 3) {
        lastShownSec = rawSec;
      }
      return lastShownSec;
    }

    updateProgress(0, total, formatCountdown(computeRemainingSec()), false);

    const ticker = setInterval(() => {
      if (!isPurging || abortPurge) return;
      const etaEl = document.getElementById("cdel-progress-eta");
      if (etaEl) {
        etaEl.textContent = formatCountdown(computeRemainingSec());
      }
    }, 200);

    for (let i = 0; i < total; i++) {
      if (abortPurge) break;

      currentIndex = i;
      phase = "deleting";
      phaseStartedAt = Date.now();

      const [href, title] = queue[i];
      const shortTitle = title.slice(0, 26) || "Untitled";
      setStatus(`Deleting: "${shortTitle}"...`);

      try {
        const chatEl = findChatByHref(href);
        if (!chatEl) throw new Error("Chat row not found in sidebar");

        await deleteChatGPTItem(chatEl);
        selectedHrefs.delete(href);
        deleted++;
      } catch (err) {
        console.warn(`[cdel] Failed deleting "${shortTitle}":`, err);
        failed++;
      }

      const actualDeleteMs = Date.now() - phaseStartedAt;
      avgDeleteMs = Math.round(avgDeleteMs * 0.65 + Math.min(actualDeleteMs, 2500) * 0.35);

      processed = i + 1;
      updateProgress(processed, total, formatCountdown(computeRemainingSec()), false);

      if (i < total - 1 && !abortPurge) {
        const waitMs = BASE_COOLDOWN + Math.floor(Math.random() * (AVG_JITTER * 2));
        phase = "cooldown";
        cooldownEndAt = Date.now() + waitMs;
        setStatus(`Cooldown ${(waitMs / 1000).toFixed(1)}s...`);
        await sleep(waitMs);
      }
    }

    clearInterval(ticker);

    const wasAborted = abortPurge;
    isPurging = false;
    abortPurge = false;

    const processedTotal = deleted + failed;
    updateProgress(
      processedTotal,
      total,
      wasAborted ? "Stopped" : "0:00 • Complete",
      !wasAborted && failed === 0
    );

    clearSelection(false);
    syncSidebarUI();
    updateToolbarUI();

    setStatus(
      `${wasAborted ? "Stopped." : "Done!"} Deleted: ${deleted}${failed ? `, Failed: ${failed}` : ""}`
    );
  }

  // --- Toolbar UI, Drag & Bottom Player Dock ---
  const PREF_KEY = "cdel_toolbar_prefs";

  function loadToolbarPrefs() {
    try {
      return JSON.parse(localStorage.getItem(PREF_KEY) || "{}");
    } catch {
      return {};
    }
  }

  function saveToolbarPrefs(patch) {
    try {
      const current = loadToolbarPrefs();
      localStorage.setItem(PREF_KEY, JSON.stringify({ ...current, ...patch }));
    } catch {}
  }

  function applyDockedMode(bar, docked) {
    const dockBtn = bar.querySelector("#cdel-dock-btn");
    if (docked) {
      bar.classList.add("cdel-docked-bottom");
      bar.style.left = "";
      bar.style.top = "";
      bar.style.right = "";
      bar.style.bottom = "";
      if (dockBtn) dockBtn.textContent = "Float";
    } else {
      bar.classList.remove("cdel-docked-bottom");
      const prefs = loadToolbarPrefs();
      if (typeof prefs.left === "number" && typeof prefs.top === "number") {
        const maxLeft = Math.max(8, window.innerWidth - bar.offsetWidth - 8);
        const maxTop = Math.max(8, window.innerHeight - bar.offsetHeight - 8);
        bar.style.left = `${Math.min(Math.max(8, prefs.left), maxLeft)}px`;
        bar.style.top = `${Math.min(Math.max(8, prefs.top), maxTop)}px`;
        bar.style.right = "auto";
        bar.style.bottom = "auto";
      }
      if (dockBtn) dockBtn.textContent = "Dock";
    }
  }

  function setupToolbarDragAndDock(bar) {
    const header = bar.querySelector(".cdel-header");
    const dockBtn = bar.querySelector("#cdel-dock-btn");

    const prefs = loadToolbarPrefs();
    applyDockedMode(bar, Boolean(prefs.docked));

    dockBtn.addEventListener("click", () => {
      const nextDocked = !bar.classList.contains("cdel-docked-bottom");
      saveToolbarPrefs({ docked: nextDocked });
      applyDockedMode(bar, nextDocked);
    });

    let dragging = false;
    let offsetX = 0;
    let offsetY = 0;

    header.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest("button")) return;

      const rect = bar.getBoundingClientRect();
      if (bar.classList.contains("cdel-docked-bottom")) {
        bar.classList.remove("cdel-docked-bottom");
        dockBtn.textContent = "Dock";
        saveToolbarPrefs({ docked: false });
      }

      bar.style.left = `${rect.left}px`;
      bar.style.top = `${rect.top}px`;
      bar.style.right = "auto";
      bar.style.bottom = "auto";

      dragging = true;
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;
      header.setPointerCapture(e.pointerId);
    });

    header.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const maxLeft = Math.max(8, window.innerWidth - bar.offsetWidth - 8);
      const maxTop = Math.max(8, window.innerHeight - bar.offsetHeight - 8);
      const left = Math.min(Math.max(8, e.clientX - offsetX), maxLeft);
      const top = Math.min(Math.max(8, e.clientY - offsetY), maxTop);

      bar.style.left = `${left}px`;
      bar.style.top = `${top}px`;
    });

    header.addEventListener("pointerup", (e) => {
      if (!dragging) return;
      dragging = false;
      header.releasePointerCapture(e.pointerId);
      saveToolbarPrefs({
        docked: false,
        left: parseInt(bar.style.left, 10),
        top: parseInt(bar.style.top, 10)
      });
    });
  }

  function createToolbar() {
    if (document.getElementById("cdel-toolbar")) return;

    const bar = document.createElement("div");
    bar.id = "cdel-toolbar";
    bar.innerHTML = `
      <div class="cdel-main-row">
        <div class="cdel-header" title="Drag to move">
          <span class="cdel-title"><span class="cdel-grip">⋮⋮</span> cdel • ChatGPT</span>
          <div class="cdel-header-actions">
            <button id="cdel-dock-btn" class="cdel-btn-ghost" title="Toggle bottom player bar">Dock</button>
            <button id="cdel-exit-btn" class="cdel-btn-ghost">Exit</button>
          </div>
        </div>
        <div class="cdel-controls">
          <button id="cdel-select-all-btn" class="cdel-btn-secondary">Select Visible</button>
          <button id="cdel-clear-btn" class="cdel-btn-secondary" disabled>Clear</button>
          <button id="cdel-delete-btn" class="cdel-btn-danger" disabled>Delete (0)</button>
        </div>
      </div>
      <div id="cdel-progress-wrap">
        <div class="cdel-progress-meta">
          <span id="cdel-progress-count">0 / 0 (0%)</span>
          <span id="cdel-progress-eta"></span>
        </div>
        <div class="cdel-progress-track">
          <div id="cdel-progress-fill"></div>
        </div>
      </div>
      <div id="cdel-status"></div>
    `;

    document.body.appendChild(bar);
    setupToolbarDragAndDock(bar);

    document.getElementById("cdel-exit-btn").addEventListener("click", () => {
      if (isPurging) abortPurge = true;
      setDeleteMode(false);
    });

    document.getElementById("cdel-select-all-btn").addEventListener("click", () => {
      resetProgress();
      getChatItems().forEach((el) => setChatSelected(el, true));
      syncSidebarUI();
      updateToolbarUI();
    });

    document.getElementById("cdel-clear-btn").addEventListener("click", () => clearSelection(true));

    document.getElementById("cdel-delete-btn").addEventListener("click", () => {
      if (isPurging) {
        abortPurge = true;
        setStatus("Stopping after current chat...");
      } else {
        runPurgeQueue();
      }
    });
  }

  function removeToolbar() {
    const bar = document.getElementById("cdel-toolbar");
    if (bar) bar.remove();
  }

  function setStatus(text) {
    const statusEl = document.getElementById("cdel-status");
    if (statusEl) statusEl.textContent = text;
  }

  function updateToolbarUI() {
    const deleteBtn = document.getElementById("cdel-delete-btn");
    const selectAllBtn = document.getElementById("cdel-select-all-btn");
    const clearBtn = document.getElementById("cdel-clear-btn");
    if (!deleteBtn) return;

    if (isPurging) {
      deleteBtn.textContent = "Stop";
      deleteBtn.disabled = false;
      selectAllBtn.disabled = true;
      clearBtn.disabled = true;
    } else {
      const count = selectedHrefs.size;
      deleteBtn.textContent = `Delete (${count})`;
      deleteBtn.disabled = count === 0;
      selectAllBtn.disabled = false;
      clearBtn.disabled = count === 0;
      setStatus("");
    }
  }

  function clearSelection(shouldResetProgress = true) {
    selectedHrefs.clear();
    lastClickedHref = null;
    syncSidebarUI();
    if (shouldResetProgress) resetProgress();
    updateToolbarUI();
  }

  // --- Block native ChatGPT rename / drag-reorder listeners on chat rows ---
  function blockNativeRowInteraction(e) {
    if (!deleteMode || isPurging || !e.isTrusted) return false;
    if (e.target.closest("#cdel-toolbar") || e.target.closest(".cdel-open-pill")) return false;
    const chatEl = findChatFromTarget(e.target);
    if (!chatEl) return false;

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    return chatEl;
  }

  ["mousedown", "dblclick", "dragstart"].forEach((evtName) => {
    document.addEventListener(evtName, blockNativeRowInteraction, true);
  });

  // --- Drag-to-Select (Paint) via Pointer Events ---
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (e.pointerType !== "mouse" || e.button !== 0) return;
      const chatEl = blockNativeRowInteraction(e);
      if (!chatEl) return;

      if (e.ctrlKey || e.metaKey || e.shiftKey) return;

      const href = chatEl.getAttribute("href");
      if (!href) return;

      const items = getChatItems();
      isPainting = true;
      didDragPaint = false;
      paintStartY = e.clientY;
      paintStartHref = href;
      paintTargetState = !selectedHrefs.has(href);
      lastPaintIndex = items.indexOf(chatEl);
    },
    true
  );

  document.addEventListener(
    "pointermove",
    (e) => {
      if (!isPainting || !deleteMode || isPurging) return;

      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      const elUnderCursor = document.elementFromPoint(e.clientX, e.clientY);
      const chatEl = findChatFromTarget(elUnderCursor);
      if (!chatEl) return;

      const items = getChatItems();
      const currentIndex = items.indexOf(chatEl);
      if (currentIndex === -1) return;

      const currentHref = chatEl.getAttribute("href");
      const movedEnough = Math.abs(e.clientY - paintStartY) > 6;

      if (!didDragPaint && (currentHref !== paintStartHref || movedEnough)) {
        didDragPaint = true;
        resetProgress();
        const startEl = findChatByHref(paintStartHref);
        if (startEl) setChatSelected(startEl, paintTargetState);
      }

      if (!didDragPaint) return;

      const from = lastPaintIndex === -1 ? currentIndex : Math.min(lastPaintIndex, currentIndex);
      const to = lastPaintIndex === -1 ? currentIndex : Math.max(lastPaintIndex, currentIndex);

      for (let i = from; i <= to; i++) {
        setChatSelected(items[i], paintTargetState);
      }

      lastPaintIndex = currentIndex;
      lastClickedHref = currentHref;
      syncSidebarUI();
      updateToolbarUI();
    },
    true
  );

  document.addEventListener(
    "pointerup",
    (e) => {
      if (!isPainting) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      if (didDragPaint) {
        suppressNextClick = true;
        setTimeout(() => {
          suppressNextClick = false;
        }, 60);
      }

      isPainting = false;
      didDragPaint = false;
      paintStartHref = null;
      lastPaintIndex = -1;
    },
    true
  );

  // --- Capture-phase click handler ---
  document.addEventListener(
    "click",
    (e) => {
      if (!deleteMode || isPurging || !e.isTrusted) return;
      if (e.target.closest("#cdel-toolbar")) return;

      if (suppressNextClick) {
        suppressNextClick = false;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        return;
      }

      const openPill = e.target.closest(".cdel-open-pill");
      if (openPill) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        const row = openPill.closest('[data-cdel-row="true"]');
        const chatEl = row?.querySelector('a[href^="/c/"]');
        if (chatEl) {
          chatEl.click();
        }
        return;
      }

      const items = getChatItems();
      const clickedChat = items.find((el) => el === e.target || el.contains(e.target));
      if (!clickedChat) return;

      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      if (e.ctrlKey || e.metaKey) {
        if (clickedChat.href) window.open(clickedChat.href, "_blank", "noopener");
        return;
      }

      const href = clickedChat.getAttribute("href");
      if (!href) return;

      resetProgress();

      if (e.shiftKey && lastClickedHref) {
        const startIdx = items.findIndex((el) => el.getAttribute("href") === lastClickedHref);
        const endIdx = items.indexOf(clickedChat);
        if (startIdx !== -1 && endIdx !== -1) {
          const from = Math.min(startIdx, endIdx);
          const to = Math.max(startIdx, endIdx);
          for (let i = from; i <= to; i++) {
            setChatSelected(items[i], true);
          }
          lastClickedHref = href;
          syncSidebarUI();
          updateToolbarUI();
          return;
        }
      }

      const nextState = !selectedHrefs.has(href);
      setChatSelected(clickedChat, nextState);
      lastClickedHref = href;

      syncSidebarUI();
      updateToolbarUI();
    },
    true
  );

  function setDeleteMode(enabled) {
    deleteMode = enabled;
    if (enabled) {
      applyTheme();
      document.body.classList.add("cdel-active");
      syncSidebarUI();
      createToolbar();
      updateToolbarUI();
    } else {
      isPainting = false;
      didDragPaint = false;
      document.documentElement.removeAttribute("data-cdel-theme");
      document.body.classList.remove("cdel-active");
      selectedHrefs.clear();
      lastClickedHref = null;
      cleanupSidebarUI();
      removeToolbar();
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.action === "GET_STATUS") {
      sendResponse({ deleteMode });
    } else if (msg.action === "TOGGLE_DELETE_MODE") {
      setDeleteMode(!deleteMode);
      sendResponse({ deleteMode });
    }
    return true;
  });
})();
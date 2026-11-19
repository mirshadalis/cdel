(() => {
  let deleteMode = false;
  let isPurging = false;
  let abortPurge = false;
  const selectedChats = new Set();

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

  function tagChatItems() {
    if (!deleteMode) return;
    getChatItems().forEach((el) => el.setAttribute("data-cdel-item", "true"));
  }

  const observer = new MutationObserver(() => {
    if (deleteMode && !isPurging) tagChatItems();
  });
  observer.observe(document.body, { childList: true, subtree: true });

  // --- Delete 1 ChatGPT Conversation ---
  async function deleteChatGPTItem(chatEl) {
    const row =
      chatEl.closest('[role="group"][data-sidebar-cycle-item]') ||
      chatEl.closest('[data-sidebar-archive-chatgpt-id]') ||
      chatEl.closest('[role="group"]') ||
      chatEl.closest("li");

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

  // --- Progress Bar Helpers ---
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

  function formatEta(ms) {
    const sec = Math.max(0, Math.ceil(ms / 1000));
    if (sec < 60) return `~${sec}s left`;
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `~${mins}m ${rem}s left`;
  }

  // --- Sequential Rate-Limited Queue ---
  async function runPurgeQueue() {
    const queue = Array.from(selectedChats);
    if (queue.length === 0) return;

    isPurging = true;
    abortPurge = false;
    updateToolbarUI();

    const total = queue.length;
    const startedAt = Date.now();
    let deleted = 0;
    let failed = 0;

    updateProgress(0, total, formatEta(total * 2200), false);

    for (let i = 0; i < total; i++) {
      if (abortPurge) break;

      const chatEl = queue[i];
      const title = chatEl.textContent.trim().slice(0, 26) || "Untitled";
      setStatus(`Deleting: "${title}"...`);

      try {
        if (!document.body.contains(chatEl)) {
          throw new Error("Chat already removed from DOM");
        }
        await deleteChatGPTItem(chatEl);
        selectedChats.delete(chatEl);
        chatEl.removeAttribute("data-cdel-selected");
        deleted++;
      } catch (err) {
        console.warn(`[cdel] Failed deleting "${title}":`, err);
        failed++;
      }

      const processed = i + 1;
      const elapsed = Date.now() - startedAt;
      const avgPerItem = elapsed / processed;
      const remainingItems = total - processed;
      const eta = remainingItems > 0 ? formatEta(avgPerItem * remainingItems) : "Finishing...";
      updateProgress(processed, total, eta, false);

      if (i < total - 1 && !abortPurge) {
        const waitMs = 1500 + Math.floor(Math.random() * 600);
        setStatus(`Cooldown ${(waitMs / 1000).toFixed(1)}s...`);
        await sleep(waitMs);
      }
    }

    const wasAborted = abortPurge;
    isPurging = false;
    abortPurge = false;

    const processedTotal = deleted + failed;
    updateProgress(
      processedTotal,
      total,
      wasAborted ? "Stopped" : "Complete",
      !wasAborted && failed === 0
    );

    clearSelection(false); // keep progress bar visible after completion
    tagChatItems();
    updateToolbarUI();

    setStatus(
      `${wasAborted ? "Stopped." : "Done!"} Deleted: ${deleted}${failed ? `, Failed: ${failed}` : ""}`
    );
  }

  // --- Toolbar UI ---
  function createToolbar() {
    if (document.getElementById("cdel-toolbar")) return;

    const bar = document.createElement("div");
    bar.id = "cdel-toolbar";
    bar.innerHTML = `
      <div class="cdel-header">
        <span>cdel • ChatGPT</span>
        <button id="cdel-exit-btn" class="cdel-btn-secondary">Exit</button>
      </div>
      <div class="cdel-controls">
        <button id="cdel-select-all-btn" class="cdel-btn-secondary">Select Visible</button>
        <button id="cdel-clear-btn" class="cdel-btn-secondary" disabled>Clear</button>
        <button id="cdel-delete-btn" class="cdel-btn-danger" disabled>Delete (0)</button>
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
      <div id="cdel-status">Click chats in the sidebar to select them.</div>
    `;

    document.body.appendChild(bar);

    document.getElementById("cdel-exit-btn").addEventListener("click", () => {
      if (isPurging) abortPurge = true;
      setDeleteMode(false);
    });

    document.getElementById("cdel-select-all-btn").addEventListener("click", () => {
      resetProgress();
      getChatItems().forEach((el) => {
        selectedChats.add(el);
        el.setAttribute("data-cdel-selected", "true");
      });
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
      const count = selectedChats.size;
      deleteBtn.textContent = `Delete (${count})`;
      deleteBtn.disabled = count === 0;
      selectAllBtn.disabled = false;
      clearBtn.disabled = count === 0;

      setStatus(
        count === 0
          ? "Click chats in the sidebar to select them."
          : `${count} chat${count === 1 ? "" : "s"} selected.`
      );
    }
  }

  function clearSelection(shouldResetProgress = true) {
    selectedChats.forEach((el) => el.removeAttribute("data-cdel-selected"));
    selectedChats.clear();
    if (shouldResetProgress) resetProgress();
    updateToolbarUI();
  }

  // --- Capture-phase click handler ---
  document.addEventListener(
    "click",
    (e) => {
      if (!deleteMode || isPurging || !e.isTrusted) return;
      if (e.target.closest("#cdel-toolbar")) return;

      const items = getChatItems();
      const clickedChat = items.find((el) => el === e.target || el.contains(e.target));
      if (!clickedChat) return;

      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      // Ctrl + Click - peak at chat in a new tab without losing selection
      if(e.ctrlKey || e.metaKey) {
        if(clickedChat.href) {
          window.open(clickedChat.href, "_blank", "noopener");
        }
        return;
      }

      resetProgress();

      if (selectedChats.has(clickedChat)) {
        selectedChats.delete(clickedChat);
        clickedChat.removeAttribute("data-cdel-selected");
      } else {
        selectedChats.add(clickedChat);
        clickedChat.setAttribute("data-cdel-selected", "true");
      }

      updateToolbarUI();
    },
    true
  );

  function setDeleteMode(enabled) {
    deleteMode = enabled;
    if (enabled) {
      document.body.classList.add("cdel-active");
      tagChatItems();
      createToolbar();
      updateToolbarUI();
    } else {
      document.body.classList.remove("cdel-active");
      clearSelection(true);
      document
        .querySelectorAll('[data-cdel-item="true"]')
        .forEach((el) => el.removeAttribute("data-cdel-item"));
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
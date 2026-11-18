(() => {
  let deleteMode = false;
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

  // Radix UI / React menus often need full pointer events, not just .click()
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
    if (deleteMode) tagChatItems();
  });
  observer.observe(document.body, { childList: true, subtree: true });

  // --- Delete 1 ChatGPT Conversation ---
  async function deleteChatGPTItem(chatEl) {
    // Step 1: Find Level 4 row container
    const row =
      chatEl.closest('[role="group"][data-sidebar-cycle-item]') ||
      chatEl.closest('[data-sidebar-archive-chatgpt-id]') ||
      chatEl.closest('[role="group"]') ||
      chatEl.closest("li");

    if (!row) throw new Error("Step 1 failed: Row container not found");
    console.log("[cdel] 1. Found row:", row);

    // Step 2: Find & click the "Chat actions" (...) menu button
    const menuBtn =
      row.querySelector('button[aria-label="Chat actions"]') ||
      row.querySelector('button[aria-haspopup="menu"]');

    if (!menuBtn) throw new Error("Step 2 failed: 'Chat actions' button not found");
    console.log("[cdel] 2. Clicking Chat actions button:", menuBtn);
    simulateClick(menuBtn);

    // Step 3: Wait for "Delete" item in the opened menu
    // Look inside the controlled menu first if aria-controls is present
    const menuId = menuBtn.getAttribute("aria-controls");
    const deleteMenuItem = await waitForElement(() => {
      const menuRoot = menuId ? document.getElementById(menuId) : document;
      return (
        document.querySelector('[data-testid="delete-chat-menu-item"]') ||
        findByText(menuRoot || document, '[role="menuitem"], button', /^delete/i)
      );
    });
    if (!deleteMenuItem) throw new Error("Step 3 failed: 'Delete' menu item not found");
    console.log("[cdel] 3. Clicking Delete menu item:", deleteMenuItem);
    simulateClick(deleteMenuItem);

    // Step 4: Wait for confirmation dialog "Delete" button
    const confirmBtn = await waitForElement(() =>
      document.querySelector('button[data-testid="delete-conversation-confirm-button"]') ||
      findByText(document, '[role="dialog"] button, [role="alertdialog"] button', /^delete/i)
    );
    if (!confirmBtn) throw new Error("Step 4 failed: Confirm Delete button not found");
    console.log("[cdel] 4. Clicking Confirm button:", confirmBtn);
    simulateClick(confirmBtn);

    await sleep(400);
    console.log("[cdel] 5. Delete flow completed!");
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
      <div id="cdel-status">Click chats in the sidebar to select them.</div>
    `;

    document.body.appendChild(bar);

    document.getElementById("cdel-exit-btn").addEventListener("click", () => {
      setDeleteMode(false);
    });

    document.getElementById("cdel-select-all-btn").addEventListener("click", () => {
      getChatItems().forEach((el) => {
        selectedChats.add(el);
        el.setAttribute("data-cdel-selected", "true");
      });
      updateToolbarUI();
    });

    document.getElementById("cdel-clear-btn").addEventListener("click", clearSelection);

    // For this commit: test deleting the FIRST selected chat only
    document.getElementById("cdel-delete-btn").addEventListener("click", async () => {
      const [firstChat] = Array.from(selectedChats);
      if (!firstChat) return;

      setStatus("Testing delete on 1 chat...");
      try {
        await deleteChatGPTItem(firstChat);
        selectedChats.delete(firstChat);
        firstChat.removeAttribute("data-cdel-selected");
        updateToolbarUI();
        setStatus("Deleted 1 chat! Check sidebar.");
      } catch (err) {
        console.error("[cdel]", err);
        setStatus(err.message);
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
    const clearBtn = document.getElementById("cdel-clear-btn");
    if (!deleteBtn || !clearBtn) return;

    const count = selectedChats.size;
    deleteBtn.textContent = `Delete (${count})`;
    deleteBtn.disabled = count === 0;
    clearBtn.disabled = count === 0;

    setStatus(
      count === 0
        ? "Click chats in the sidebar to select them."
        : `${count} chat${count === 1 ? "" : "s"} selected.`
    );
  }

  function clearSelection() {
    selectedChats.forEach((el) => el.removeAttribute("data-cdel-selected"));
    selectedChats.clear();
    updateToolbarUI();
  }

  // --- Capture-phase click handler ---
  document.addEventListener(
    "click",
    (e) => {
      // Important: !e.isTrusted lets our own simulateClick() calls pass through!
      if (!deleteMode || !e.isTrusted) return;
      if (e.target.closest("#cdel-toolbar")) return;

      const items = getChatItems();
      const clickedChat = items.find((el) => el === e.target || el.contains(e.target));
      if (!clickedChat) return;

      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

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
      clearSelection();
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
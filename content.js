(() => {
  let deleteMode = false;
  const selectedChats = new Set();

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

    document.getElementById("cdel-delete-btn").addEventListener("click", () => {
      const titles = Array.from(selectedChats).map((el) => el.textContent.trim());
      console.log("[cdel] Dry-run delete queue:", titles);
      setStatus(`Dry-run: ${titles.length} chat(s) logged to Console.`);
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
      if (!deleteMode) return;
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
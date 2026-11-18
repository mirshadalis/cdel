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

  // Keep newly loaded/scrolled sidebar chats tagged while Delete Mode is active
  const observer = new MutationObserver(() => {
    if (deleteMode) tagChatItems();
  });
  observer.observe(document.body, { childList: true, subtree: true });

  // Capture-phase listener stops ChatGPT from opening a chat when clicked in Delete Mode
  document.addEventListener(
    "click",
    (e) => {
      if (!deleteMode) return;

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

      console.log(`[cdel] Selected count: ${selectedChats.size}`);
    },
    true // true = capture phase (runs before React's click handlers)
  );

  function setDeleteMode(enabled) {
    deleteMode = enabled;
    if (enabled) {
      document.body.classList.add("cdel-active");
      tagChatItems();
      console.log(`[cdel] Delete Mode ON. Found ${getChatItems().length} chats.`);
    } else {
      document.body.classList.remove("cdel-active");
      selectedChats.forEach((el) => el.removeAttribute("data-cdel-selected"));
      selectedChats.clear();
      document
        .querySelectorAll('[data-cdel-item="true"]')
        .forEach((el) => el.removeAttribute("data-cdel-item"));
      console.log("[cdel] Delete Mode OFF.");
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
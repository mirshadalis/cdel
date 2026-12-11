const statusEl = document.getElementById("status");
const toggleBtn = document.getElementById("toggle-btn");

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function renderState(deleteMode) {
  if (deleteMode) {
    toggleBtn.textContent = "Exit Delete Mode";
    toggleBtn.classList.add("active");
    statusEl.textContent = "Delete Mode is ON. Click chats to select.";
  } else {
    toggleBtn.textContent = "Enable Delete Mode";
    toggleBtn.classList.remove("active");
    statusEl.textContent = "Ready on ChatGPT.";
  }
}

async function init() {
  const tab = await getActiveTab();
  if (!tab?.id) return;

  chrome.tabs.sendMessage(tab.id, { action: "GET_STATUS" }, (res) => {
    if (chrome.runtime.lastError || !res) {
      statusEl.textContent = "Open chatgpt.com and refresh.";
      toggleBtn.disabled = true;
      return;
    }
    toggleBtn.disabled = false;
    renderState(res.deleteMode);
  });
}

toggleBtn.addEventListener("click", async () => {
  const tab = await getActiveTab();
  if (!tab?.id) return;

  chrome.tabs.sendMessage(tab.id, { action: "TOGGLE_DELETE_MODE" }, (res) => {
    if (res) {
      renderState(res.deleteMode);
      window.close();
    }
  });
});

init();
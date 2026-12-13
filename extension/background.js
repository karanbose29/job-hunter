import { captureTab, offLimits, openShare } from "./lib.js";

const MENU = "send-job";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU, title: "Send job to Job Hunter", contexts: ["page", "selection"], documentUrlPatterns: ["http://*/*", "https://*/*"] });
  });
});

// The click is handled here, not by openPanelOnActionClick: Chrome gives access to the page only
// through this event, and the panel needs that to send the page or to recognise its job.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
chrome.action.onClicked.addListener((tab) => {
  // First, with nothing awaited before it: Chrome opens the panel only during the click itself.
  chrome.sidePanel.open({ windowId: tab.windowId });
  // A panel that is already open looks at the tab again. With none open yet, nobody is listening.
  chrome.runtime.sendMessage({ type: "tab-allowed" }).catch(() => {});
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU || !tab || offLimits(info.pageUrl)) return;
  // Pages Chrome protects (its Web Store, for example) cannot be read; what the click carries is enough.
  const page = await captureTab(tab).catch(() => ({ url: info.pageUrl, title: tab.title ?? "", text: info.selectionText ?? "" }));
  await openShare(tab, page);
});

const NAKSA_APP = "https://app.naksa.ink";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "naksa-open-pdf-studio",
      title: "Sign / AES-256 Encrypt PDF in Naksa",
      contexts: ["page", "link"]
    });
    chrome.contextMenus.create({
      id: "naksa-clip-selection",
      title: "Clip Selection to Naksa Notes",
      contexts: ["selection"]
    });
    chrome.contextMenus.create({
      id: "naksa-new-whiteboard",
      title: "Open Naksa Infinite Whiteboard",
      contexts: ["page"]
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "naksa-open-pdf-studio") {
    const target = info.linkUrl || info.pageUrl || (tab && tab.url) || "";
    const qs = target ? `?source_url=${encodeURIComponent(target)}&utm_source=extension` : "?utm_source=extension";
    chrome.tabs.create({ url: `${NAKSA_APP}/media-studio${qs}` });
    return;
  }
  if (info.menuItemId === "naksa-clip-selection") {
    const text = (info.selectionText || "").trim().slice(0, 2000);
    const title = (tab && tab.title) ? tab.title.slice(0, 140) : "Web Clip";
    const url = (tab && tab.url) ? tab.url : "";
    const qs = `?clip_title=${encodeURIComponent(title)}&clip_url=${encodeURIComponent(url)}&clip_text=${encodeURIComponent(text)}&utm_source=extension`;
    chrome.tabs.create({ url: `${NAKSA_APP}/${qs}` });
    return;
  }
  if (info.menuItemId === "naksa-new-whiteboard") {
    chrome.tabs.create({ url: `${NAKSA_APP}/whiteboard?utm_source=extension` });
  }
});

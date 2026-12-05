const NAKSA_APP = "https://app.naksa.ink";

document.querySelectorAll(".action-card[data-url]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const url = btn.getAttribute("data-url");
    if (url) chrome.tabs.create({ url });
  });
});

chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  const tab = tabs && tabs[0];
  if (!tab || !tab.url) return;

  const lowerUrl = tab.url.toLowerCase();
  const isPdf = lowerUrl.endsWith(".pdf") || lowerUrl.includes(".pdf?") || lowerUrl.includes("/pdf/");
  if (isPdf) {
    const card = document.getElementById("pdf-detected-card");
    const titleEl = document.getElementById("pdf-title");
    const openBtn = document.getElementById("btn-open-active-pdf");
    if (card && titleEl && openBtn) {
      titleEl.textContent = tab.title || tab.url.split("/").pop() || "PDF Document";
      card.classList.remove("hidden");
      openBtn.addEventListener("click", () => {
        const qs = `?source_url=${encodeURIComponent(tab.url)}&utm_source=extension_pdf_detect`;
        chrome.tabs.create({ url: `${NAKSA_APP}/media-studio${qs}` });
      });
    }
  }

  const clipBtn = document.getElementById("btn-clip-page");
  if (clipBtn) {
    clipBtn.addEventListener("click", () => {
      const title = (tab.title || "Web Clip").slice(0, 140);
      const url = tab.url || "";
      const qs = `?clip_title=${encodeURIComponent(title)}&clip_url=${encodeURIComponent(url)}&utm_source=extension_clipper`;
      chrome.tabs.create({ url: `${NAKSA_APP}/${qs}` });
    });
  }
});

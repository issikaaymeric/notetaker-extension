const root = document.querySelector<HTMLDivElement>("#popup-root");
if (root) {
  root.innerHTML = `
    <style>
      body { width: 260px; margin: 0; padding: 18px; color: #172033; font: 13px system-ui, sans-serif; }
      h2 { margin: 0 0 7px; font-size: 16px; }
      p { color: #778198; line-height: 1.5; }
      button { width: 100%; padding: 10px; border: 0; border-radius: 8px; color: white; background: #4f5fd2; font-weight: 700; cursor: pointer; }
    </style>
    <h2>Study Notes AI</h2>
    <p>Capture YouTube captions and turn them into study notes.</p>
    <button id="open">Open side panel</button>
  `;
  root.querySelector("#open")?.addEventListener("click", async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id !== undefined) await chrome.sidePanel.open({ tabId: tab.id });
    window.close();
  });
}
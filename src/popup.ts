const root = document.querySelector<HTMLDivElement>("#popup-root");
if (root) {
  root.innerHTML = [
    '<main class="popup-shell">',
    '<header class="popup-header"><span class="popup-mark" aria-hidden="true">N</span><span class="popup-brand">NOTETAKER</span></header>',
    '<section class="popup-content"><h1>Keep learning.</h1>',
    '<p>Capture a lecture, follow the transcript, and turn what you hear into clear study notes.</p>',
    '<div class="popup-capabilities"><span><i></i>YouTube captions</span><span><i></i>Tab audio capture</span><span><i></i>Structured study notes</span></div>',
    '<button id="open" type="button">Open workspace <span aria-hidden="true">→</span></button><p id="popup-error" class="popup-error" role="alert" hidden></p></section>',
    '<footer class="popup-footer">A quieter way to study</footer></main>',
    '<style>',
    ':root{color-scheme:light dark;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","SF Pro Display",Inter,sans-serif;-webkit-font-smoothing:antialiased}*{box-sizing:border-box}body{width:320px;margin:0;color:#18181b;background:#fafafa}.popup-shell{overflow:hidden;background:#fafafa}.popup-header{display:flex;align-items:center;gap:10px;padding:17px 18px 14px;border-bottom:1px solid #00000012}.popup-mark{display:grid;width:32px;height:32px;place-items:center;border-radius:10px;color:white;background:#18181b;font-size:15px;font-weight:700}.popup-brand{color:#71717a;font-size:10px;font-weight:750;letter-spacing:.16em}.popup-content{padding:22px 18px 20px}h1{margin:0;font-size:23px;font-weight:700;letter-spacing:-.045em}.popup-content>p{margin:9px 0 0;color:#71717a;font-size:12px;line-height:1.65}.popup-capabilities{display:grid;gap:11px;margin:21px 0 22px;padding:15px;border:1px solid #00000012;border-radius:13px;background:white}.popup-capabilities span{display:flex;align-items:center;gap:9px;color:#52525b;font-size:11px}.popup-capabilities i{width:6px;height:6px;border-radius:50%;background:#007aff}button{display:flex;width:100%;height:39px;align-items:center;justify-content:center;gap:8px;border:0;border-radius:10px;color:white;background:#007aff;font:inherit;font-size:12px;font-weight:650;cursor:pointer;transition:background .18s ease-out,transform .18s ease-out}button:hover{background:#006be6}button:active{transform:scale(.985)}button:focus-visible{outline:2px solid #007aff;outline-offset:3px}.popup-error{color:#be123c!important;font-size:11px!important}.popup-footer{padding:11px 18px;border-top:1px solid #00000010;color:#a1a1aa;font-size:10px}@media(prefers-color-scheme:dark){body,.popup-shell{color:#fafafa;background:#18181b}.popup-header,.popup-footer{border-color:#ffffff14}.popup-mark{color:#18181b;background:#f4f4f5}.popup-capabilities{border-color:#ffffff17;background:#27272a}.popup-capabilities span{color:#d4d4d8}}@media(prefers-reduced-motion:reduce){*,*::before,*::after{transition-duration:.01ms!important}}',
    '</style>'
  ].join("");
  root.querySelector<HTMLButtonElement>("#open")?.addEventListener("click", async () => {
    const button = root.querySelector<HTMLButtonElement>("#open");
    const error = root.querySelector<HTMLParagraphElement>("#popup-error");
    if (button) { button.disabled = true; button.textContent = "Opening workspace…"; }
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id === undefined) throw new Error("Open a website tab, then try again.");
      await chrome.sidePanel.open({ tabId: tab.id });
      window.close();
    } catch (cause) {
      if (error) { error.hidden = false; error.textContent = cause instanceof Error ? cause.message : "Could not open the workspace."; }
      if (button) { button.disabled = false; button.textContent = "Try again"; }
    }
  });
}

let stream: MediaStream | null = null;
let audioContext: AudioContext | null = null;
let socket: WebSocket | null = null;
let processor: ScriptProcessorNode | null = null;
let source: MediaStreamAudioSourceNode | null = null;
let activeSessionId: string | null = null;
let activeApiBaseUrl = "";
let shouldReconnect = false;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let reconnectAttempt = 0;
let packetCount = 0;
let statusText = "Idle";
let finalizeResolver: (() => void) | null = null;
const pendingAudio: ArrayBuffer[] = [];
const MAX_BUFFERED_PACKETS = 20; // approximately five seconds at 4096 samples / 16 kHz

function sendStatus(message: string) {
  statusText = message;
  void chrome.runtime.sendMessage({ type: "AUDIO_CAPTURE_STATUS", message }).catch(() => undefined);
}

function sendPacketStatus() {
  void chrome.runtime.sendMessage({ type: "AUDIO_PACKET_STATUS", packetCount }).catch(() => undefined);
}

function toPcm16(input: Float32Array): ArrayBuffer {
  const output = new Int16Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, input[i]));
    output[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return output.buffer;
}

function clearConnectionTimers() {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  reconnectTimer = null;
  heartbeatTimer = null;
}

function scheduleReconnect() {
  if (!shouldReconnect || reconnectTimer) return;
  const delay = Math.min(15_000, 500 * 2 ** Math.min(reconnectAttempt, 5));
  reconnectAttempt += 1;
  sendStatus("Transcription disconnected · reconnecting in " + Math.ceil(delay / 1000) + "s");
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectSocket();
  }, delay);
}

function connectSocket() {
  if (!shouldReconnect || !activeSessionId || !activeApiBaseUrl) return;
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  const wsUrl = activeApiBaseUrl.replace(/^http/, "ws").replace(/\/$/, "") +
    "/ws/audio/" + encodeURIComponent(activeSessionId);
  let current: WebSocket;
  try {
    current = new WebSocket(wsUrl);
  } catch {
    scheduleReconnect();
    return;
  }
  socket = current;
  current.binaryType = "arraybuffer";

  current.onopen = () => {
    if (socket !== current || !shouldReconnect) {
      current.close();
      return;
    }
    reconnectAttempt = 0;
    sendStatus("Audio stream connected · Deepgram ready");
    while (pendingAudio.length && current.readyState === WebSocket.OPEN) {
      current.send(pendingAudio.shift() as ArrayBuffer);
    }
    heartbeatTimer = setInterval(() => {
      if (current.readyState === WebSocket.OPEN) current.send("PING");
    }, 20_000);
  };

  current.onmessage = (event) => {
    if (event.data === "PONG") return;
    try {
      const payload = JSON.parse(String(event.data));
      if (payload.type === "transcript") {
        void chrome.runtime.sendMessage({ type: "AUDIO_TRANSCRIPT", payload }).catch(() => undefined);
      } else if (payload.type === "error") {
        const message = payload.message || "Transcription provider error.";
        if (/not configured|session not found|unauthorized/i.test(message)) {
          void stopCapture(false).then(() => sendStatus(message));
          return;
        }
        sendStatus(message);
      } else {
        sendStatus(payload.message || payload.type || "Audio stream active");
        if (/audio capture finalized/i.test(payload.message || "")) finalizeResolver?.();
      }
    } catch {
      sendStatus("Received an unreadable transcription event.");
    }
  };

  current.onerror = () => sendStatus("Transcription connection interrupted.");
  current.onclose = () => {
    if (socket === current) socket = null;
    clearConnectionTimers();
    if (shouldReconnect) scheduleReconnect();
    else sendStatus("Audio capture stopped.");
  };
}

async function startCapture(streamId: string, apiBaseUrl: string, sessionId: string) {
  await stopCapture(false);
  activeSessionId = sessionId;
  activeApiBaseUrl = apiBaseUrl;
  shouldReconnect = true;
  reconnectAttempt = 0;
  packetCount = 0;
  pendingAudio.length = 0;
  stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: "tab",
        chromeMediaSourceId: streamId
      } as MediaTrackConstraints
    } as unknown as MediaTrackConstraints,
    video: false
  });
  audioContext = new AudioContext({ sampleRate: 16000 });
  await audioContext.resume();
  source = audioContext.createMediaStreamSource(stream);
  processor = audioContext.createScriptProcessor(4096, 1, 1);
  processor.onaudioprocess = (event) => {
    if (!shouldReconnect) return;
    const packet = toPcm16(event.inputBuffer.getChannelData(0));
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(packet);
      packetCount += 1;
      if (packetCount % 4 === 0) sendPacketStatus();
    } else {
      if (pendingAudio.length >= MAX_BUFFERED_PACKETS) pendingAudio.shift();
      pendingAudio.push(packet);
    }
  };
  source.connect(processor);
  processor.connect(audioContext.destination);
  await chrome.storage.local.set({
    audioCaptureState: { active: true, sessionId, apiBaseUrl, startedAt: Date.now() }
  });
  connectSocket();
  sendStatus("Tab audio captured · connecting to Deepgram");
}

async function stopCapture(notify = true) {
  shouldReconnect = false;
  clearConnectionTimers();
  if (processor) {
    processor.onaudioprocess = null;
    processor.disconnect();
    processor = null;
  }
  source?.disconnect();
  source = null;
  if (socket) {
    const current = socket;
    socket = null;
    if (current.readyState === WebSocket.OPEN) {
      try {
        const finalized = new Promise<void>((resolve) => {
          finalizeResolver = resolve;
          setTimeout(resolve, 5000);
        });
        current.send("STOP");
        await finalized;
      } catch { /* Provider may already be closed. */ }
      finally { finalizeResolver = null; }
    }
    if (current.readyState === WebSocket.OPEN || current.readyState === WebSocket.CONNECTING) current.close(1000, "Capture stopped");
  }
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  if (audioContext) await audioContext.close().catch(() => undefined);
  audioContext = null;
  activeSessionId = null;
  activeApiBaseUrl = "";
  pendingAudio.length = 0;
  await chrome.storage.local.set({ audioCaptureState: { active: false, stoppedAt: Date.now() } });
  if (notify) sendStatus("Audio capture stopped.");
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "OFFSCREEN_START_AUDIO") {
    void startCapture(message.streamId, message.apiBaseUrl, message.sessionId)
      .then(() => sendResponse?.({ started: true }))
      .catch(async (error: unknown) => {
        await stopCapture(false);
        sendStatus(error instanceof Error ? error.message : "Could not start audio capture.");
        sendResponse?.({ started: false, error: error instanceof Error ? error.message : String(error) });
      });
    return true;
  }
  if (message?.type === "OFFSCREEN_STOP_AUDIO") {
    void stopCapture().then(() => sendResponse?.({ stopped: true }));
    return true;
  }
  if (message?.type === "OFFSCREEN_GET_STATE") {
    sendResponse?.({
      active: shouldReconnect && Boolean(stream),
      sessionId: activeSessionId,
      packetCount,
      status: statusText
    });
    return false;
  }
  return false;
});

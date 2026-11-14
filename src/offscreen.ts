let stream: MediaStream | null = null;
let audioContext: AudioContext | null = null;
let socket: WebSocket | null = null;
let processor: ScriptProcessorNode | null = null;
let source: MediaStreamAudioSourceNode | null = null;

function sendStatus(message: string) {
  void chrome.runtime.sendMessage({ type: "AUDIO_CAPTURE_STATUS", message }).catch(() => undefined);
}

function toPcm16(input: Float32Array): ArrayBuffer {
  const output = new Int16Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, input[i]));
    output[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return output.buffer;
}

async function startCapture(streamId: string, apiBaseUrl: string, sessionId: string) {
  await stopCapture(false);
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
  const wsUrl = apiBaseUrl.replace(/^http/, "ws").replace(/\/$/, "") +
    `/ws/audio/${encodeURIComponent(sessionId)}`;
  socket = new WebSocket(wsUrl);
  socket.binaryType = "arraybuffer";
  let packetCount = 0;
  socket.onopen = () => {
    sendStatus("Audio capture connected · live transcription active");
    if (!audioContext || !source || !processor) return;
    processor.onaudioprocess = (event) => {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(toPcm16(event.inputBuffer.getChannelData(0)));
        packetCount += 1;
        if (packetCount % 4 === 0) {
          void chrome.runtime.sendMessage({ type: "AUDIO_PACKET_STATUS", packetCount }).catch(() => undefined);
        }
      }
    };
    source.connect(processor);
    processor.connect(audioContext.destination);
  };
  socket.onmessage = (event) => {
    try {
      const payload = JSON.parse(String(event.data));
      if (payload.type === "transcript") {
        void chrome.runtime.sendMessage({ type: "AUDIO_TRANSCRIPT", payload }).catch(() => undefined);
      } else {
        void chrome.runtime.sendMessage({ type: "AUDIO_CAPTURE_STATUS", message: payload.message || payload.type }).catch(() => undefined);
      }
    } catch {
      sendStatus("Received an unreadable transcription event.");
    }
  };
  socket.onerror = () => sendStatus("Audio transcription connection failed. Check backend configuration.");
  socket.onclose = () => sendStatus("Audio transcription connection closed.");
}

async function stopCapture(notify = true) {
  if (processor) {
    processor.onaudioprocess = null;
    processor.disconnect();
    processor = null;
  }
  source?.disconnect();
  source = null;
  if (socket && socket.readyState === WebSocket.OPEN) socket.close(1000, "Capture stopped");
  socket = null;
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  if (audioContext) await audioContext.close().catch(() => undefined);
  audioContext = null;
  if (notify) sendStatus("Audio capture stopped.");
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "OFFSCREEN_START_AUDIO") {
    void startCapture(message.streamId, message.apiBaseUrl, message.sessionId)
      .catch((error: unknown) => sendStatus(error instanceof Error ? error.message : "Could not start audio capture."));
  }
  if (message?.type === "OFFSCREEN_STOP_AUDIO") void stopCapture();
});

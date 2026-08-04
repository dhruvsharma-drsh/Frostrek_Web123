(function () {
	if (window.__frostyWidgetLoaded) return;
	window.__frostyWidgetLoaded = true;

	function getScriptEl() {
		if (document.currentScript) return document.currentScript;
		var scripts = document.getElementsByTagName("script");
		for (var i = scripts.length - 1; i >= 0; i -= 1) {
			var src = scripts[i].getAttribute("src") || "";
			if (src.indexOf("widget.js") !== -1) return scripts[i];
		}
		return null;
	}

	var script = getScriptEl();
	var apiKey = script ? String(script.getAttribute("data-api-key") || "").trim() : "";
	var apiUrl = script ? script.getAttribute("data-api-url") : "";
	var botName = (script && script.getAttribute("data-bot-name")) || "Frosty";
	var channel = (script && script.getAttribute("data-channel")) || "website";
	if (channel === "website_bot" || channel === "dashboard-preview" || channel === "web") {
		channel = "website";
	}

	if (!apiUrl) {
		apiUrl = "{{BOT_API_URL}}";
	}

	if (!apiKey) {
		console.error("[Frosty Widget] Missing data-api-key on script tag");
		return;
	}

	var sessionId = "fw_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
	var mediaRecorder = null;
	var recordingChunks = [];
	var isRecording = false;

	var style = document.createElement("style");
	style.textContent = ""
		+ ".frosty-btn{position:fixed;right:20px;bottom:20px;width:58px;height:58px;border-radius:50%;border:none;background:#0b8f7a;color:#fff;cursor:pointer;box-shadow:0 8px 20px rgba(0,0,0,.22);z-index:2147483000;font:700 14px/1 sans-serif}"
		+ ".frosty-card{position:fixed;right:20px;bottom:88px;width:330px;max-width:calc(100vw - 24px);height:460px;background:#fff;border:1px solid #d7d7d7;border-radius:14px;display:none;flex-direction:column;box-shadow:0 16px 40px rgba(0,0,0,.2);z-index:2147483000;overflow:hidden}"
		+ ".frosty-head{background:#0b8f7a;color:#fff;padding:12px 14px;font:700 14px/1.2 sans-serif;display:flex;justify-content:space-between;align-items:center}"
		+ ".frosty-close{background:transparent;border:none;color:#fff;font-size:18px;cursor:pointer}"
		+ ".frosty-log{flex:1;padding:12px;overflow:auto;background:#f8faf9}"
		+ ".frosty-row{display:flex;margin:8px 0}"
		+ ".frosty-row.user{justify-content:flex-end}"
		+ ".frosty-bubble{max-width:80%;padding:8px 10px;border-radius:10px;font:13px/1.35 sans-serif;white-space:pre-wrap;word-break:break-word}"
		+ ".frosty-row.user .frosty-bubble{background:#0b8f7a;color:#fff;border-bottom-right-radius:2px}"
		+ ".frosty-row.bot .frosty-bubble{background:#fff;border:1px solid #d6e0dc;color:#152321;border-bottom-left-radius:2px}"
		+ ".frosty-foot{display:flex;gap:8px;padding:10px;border-top:1px solid #ececec;background:#fff}"
		+ ".frosty-input{flex:1;border:1px solid #c7d6d1;border-radius:9px;padding:8px 10px;font:13px sans-serif;outline:none}"
		+ ".frosty-send,.frosty-mic{border:none;border-radius:9px;padding:8px 10px;cursor:pointer;font:700 12px sans-serif}"
		+ ".frosty-send{background:#0b8f7a;color:#fff}"
		+ ".frosty-mic{background:#ecf6f3;color:#0f6658}"
		+ ".frosty-mic.rec{background:#ffdcdc;color:#8f1a1a}";
	document.head.appendChild(style);

	var btn = document.createElement("button");
	btn.className = "frosty-btn";
	btn.textContent = "Chat";

	var card = document.createElement("div");
	card.className = "frosty-card";

	var head = document.createElement("div");
	head.className = "frosty-head";
	head.innerHTML = "<span>" + botName + "</span>";

	var closeBtn = document.createElement("button");
	closeBtn.className = "frosty-close";
	closeBtn.textContent = "×";
	head.appendChild(closeBtn);

	var log = document.createElement("div");
	log.className = "frosty-log";

	var foot = document.createElement("div");
	foot.className = "frosty-foot";

	var input = document.createElement("input");
	input.className = "frosty-input";
	input.placeholder = "Type your message...";

	var micBtn = document.createElement("button");
	micBtn.className = "frosty-mic";
	micBtn.type = "button";
	micBtn.textContent = "Mic";

	var sendBtn = document.createElement("button");
	sendBtn.className = "frosty-send";
	sendBtn.type = "button";
	sendBtn.textContent = "Send";

	foot.appendChild(input);
	foot.appendChild(micBtn);
	foot.appendChild(sendBtn);

	card.appendChild(head);
	card.appendChild(log);
	card.appendChild(foot);

	document.body.appendChild(btn);
	document.body.appendChild(card);

	function addMsg(role, text) {
		var row = document.createElement("div");
		row.className = "frosty-row " + (role === "user" ? "user" : "bot");
		var bubble = document.createElement("div");
		bubble.className = "frosty-bubble";
		bubble.textContent = text;
		row.appendChild(bubble);
		log.appendChild(row);
		log.scrollTop = log.scrollHeight;
	}

	function playAudioFromBase64(b64, mimeType) {
		if (!b64) return;
		try {
			var mime = mimeType || "audio/mpeg";
			var audio = new Audio("data:" + mime + ";base64," + b64);
			audio.play().catch(function () {
				console.warn("[Frosty Widget] Audio autoplay blocked by browser");
			});
		} catch (e) {
			console.warn("[Frosty Widget] Failed to play audio", e);
		}
	}

	async function sendTextMessage(text) {
		var body = {
			message: text,
			session_id: sessionId,
			channel: channel,
			messages: [{ role: "user", content: text }]
		};

		var resp = await fetch(apiUrl, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"x-api-key": apiKey
			},
			body: JSON.stringify(body)
		});

		var data = await resp.json();
		if (!resp.ok) {
			throw new Error((data && data.detail) || "Request failed");
		}

		var reply = data.response || "I could not process that.";
		addMsg("bot", reply);
		if (data.audio_base64) {
			playAudioFromBase64(data.audio_base64, data.audio_mime_type);
		}
	}

	async function sendVoiceBlob(blob) {
		var fd = new FormData();
		fd.append("session_id", sessionId);
		fd.append("message", "[Voice message]");
		fd.append("type", "voice");
		fd.append("voice_reply", "true");
		fd.append("audio", blob, "voice-message.webm");

		var resp = await fetch(apiUrl, {
			method: "POST",
			headers: {
				"x-api-key": apiKey
			},
			body: fd
		});

		var data = await resp.json();
		if (!resp.ok) {
			throw new Error((data && data.detail) || "Voice request failed");
		}

		var reply = data.response || "I could not process that.";
		addMsg("bot", reply);
		if (data.audio_base64) {
			playAudioFromBase64(data.audio_base64, data.audio_mime_type);
		}
	}

	async function startRecording() {
		var stream = await navigator.mediaDevices.getUserMedia({ audio: true });
		recordingChunks = [];
		mediaRecorder = new MediaRecorder(stream, { mimeType: "audio/webm" });

		mediaRecorder.ondataavailable = function (event) {
			if (event.data && event.data.size > 0) {
				recordingChunks.push(event.data);
			}
		};

		mediaRecorder.onstop = async function () {
			try {
				var blob = new Blob(recordingChunks, { type: "audio/webm" });
				if (blob.size < 200) {
					addMsg("bot", "I could not hear that clearly. Please try again.");
					return;
				}
				addMsg("user", "(voice)");
				await sendVoiceBlob(blob);
			} catch (e) {
				console.error("[Frosty Widget] Voice send failed", e);
				addMsg("bot", "Could not process your voice right now.");
			} finally {
				if (mediaRecorder && mediaRecorder.stream) {
					mediaRecorder.stream.getTracks().forEach(function (t) { t.stop(); });
				}
			}
		};

		mediaRecorder.start();
	}

	async function toggleMic() {
		try {
			if (!isRecording) {
				isRecording = true;
				micBtn.classList.add("rec");
				micBtn.textContent = "Stop";
				await startRecording();
			} else {
				isRecording = false;
				micBtn.classList.remove("rec");
				micBtn.textContent = "Mic";
				if (mediaRecorder && mediaRecorder.state !== "inactive") {
					mediaRecorder.stop();
				}
			}
		} catch (e) {
			isRecording = false;
			micBtn.classList.remove("rec");
			micBtn.textContent = "Mic";
			console.error("[Frosty Widget] Microphone error", e);
			addMsg("bot", "Microphone access is blocked. Please allow mic permission.");
		}
	}

	async function sendCurrentText() {
		var text = (input.value || "").trim();
		if (!text) return;
		input.value = "";
		addMsg("user", text);
		try {
			await sendTextMessage(text);
		} catch (e) {
			console.error("[Frosty Widget] Text send failed", e);
			addMsg("bot", "Could not send your message. Please try again.");
		}
	}

	var isDraggingBtn = false;
	var hasDraggedBtn = false;
	var dragStartX = 0, dragStartY = 0, btnStartLeft = 0;
	var btnSnappedSide = "right";

	function updateCardPosition() {
		if (btnSnappedSide === "left") {
			card.style.right = "auto";
			card.style.left = "20px";
		} else {
			card.style.left = "auto";
			card.style.right = "20px";
		}
	}

	function startBtnDrag(clientX, clientY) {
		isDraggingBtn = true;
		hasDraggedBtn = false;
		dragStartX = clientX;
		dragStartY = clientY;
		var rect = btn.getBoundingClientRect();
		btnStartLeft = rect.left;
		btn.style.right = "auto";
		btn.style.left = btnStartLeft + "px";
		btn.style.transition = "none";
		btn.style.cursor = "grabbing";
	}

	function moveBtnDrag(clientX, clientY) {
		if (!isDraggingBtn) return;
		var dx = clientX - dragStartX;
		var dy = clientY - dragStartY;
		if (Math.hypot(dx, dy) > 5) hasDraggedBtn = true;
		if (!hasDraggedBtn) return;
		var newLeft = Math.max(10, Math.min(window.innerWidth - 68, btnStartLeft + dx));
		btn.style.left = newLeft + "px";
	}

	function endBtnDrag() {
		if (!isDraggingBtn) return;
		isDraggingBtn = false;
		btn.style.cursor = "pointer";
		btn.style.transition = "left 0.35s cubic-bezier(0.25, 1, 0.5, 1)";
		var rect = btn.getBoundingClientRect();
		var centerX = rect.left + rect.width / 2;
		if (centerX < window.innerWidth / 2) {
			btnSnappedSide = "left";
			btn.style.right = "auto";
			btn.style.left = "20px";
		} else {
			btnSnappedSide = "right";
			btn.style.left = (window.innerWidth - 78) + "px";
			setTimeout(function() {
				if (!isDraggingBtn && btnSnappedSide === "right") {
					btn.style.left = "auto";
					btn.style.right = "20px";
				}
			}, 360);
		}
		updateCardPosition();
	}

	btn.addEventListener("mousedown", function(e) { e.preventDefault(); startBtnDrag(e.clientX, e.clientY); });
	window.addEventListener("mousemove", function(e) { moveBtnDrag(e.clientX, e.clientY); });
	window.addEventListener("mouseup", function() { endBtnDrag(); });
	btn.addEventListener("touchstart", function(e) { if (e.touches.length === 1) startBtnDrag(e.touches[0].clientX, e.touches[0].clientY); });
	window.addEventListener("touchmove", function(e) { if (e.touches.length === 1) moveBtnDrag(e.touches[0].clientX, e.touches[0].clientY); }, { passive: false });
	window.addEventListener("touchend", function() { endBtnDrag(); });

	btn.addEventListener("click", function () {
		if (hasDraggedBtn) return;
		updateCardPosition();
		card.style.display = "flex";
		btn.style.display = "none";
	});

	closeBtn.addEventListener("click", function () {
		card.style.display = "none";
		btn.style.display = "block";
	});

	sendBtn.addEventListener("click", sendCurrentText);
	input.addEventListener("keydown", function (e) {
		if (e.key === "Enter") sendCurrentText();
	});
	micBtn.addEventListener("click", toggleMic);

	addMsg("bot", "Hi, I am " + botName + ". You can type or use voice.");
})();
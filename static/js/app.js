/**
 * 家属监护面板 — App shell
 * Two-column layout: left video, right status + advice.
 * History section for past recordings.
 * Supports pause/resume and live camera recording.
 */

// ============================================================
// DOM refs
// ============================================================
const playerWrapper  = document.getElementById('playerWrapper');
const webcamVideo    = document.getElementById('webcamVideo');
const overlayCanvas  = document.getElementById('overlayCanvas');
const cameraControls = document.getElementById('cameraControls');
const cameraSelect   = document.getElementById('cameraSelect');
const cameraBtn      = document.getElementById('cameraBtn');
const cameraFps      = document.getElementById('cameraFps');
const fileInput      = document.getElementById('fileInput');

const trafficValue   = document.getElementById('trafficValue');
const obstacleValue  = document.getElementById('obstacleValue');
const blindPathValue = document.getElementById('blindPathValue');

function resetStatusDisplay() {
    if (trafficValue) {
        trafficValue.textContent = '—';
        trafficValue.style.color = '';
    }
    if (obstacleValue) {
        obstacleValue.textContent = '—';
        obstacleValue.style.color = '';
    }
    if (blindPathValue) {
        blindPathValue.textContent = '—';
        blindPathValue.style.color = '';
    }
}
const adviceText     = document.getElementById('adviceText');

const historyToggle  = document.getElementById('historyToggle');
const historySection = document.getElementById('historySection');
const historyList    = document.getElementById('historyList');
const historyCount   = document.getElementById('historyCount');

// ============================================================
// State
// ============================================================
let currentResult   = null;
let cameraStream    = null;
let cameraActive    = false;

let detectRenderId  = null;
let lastAdviceTime  = 0;
let lastScenario    = '';
let lastAdvice      = '';
let videoUrl        = null;
let mediaRecorder   = null;
let recordedChunks  = [];
const tracker       = new ObjectTracker();

// ============================================================
// Camera lifecycle
// ============================================================
async function initCameraPreview() {
    try {
        const probe = await navigator.mediaDevices.getUserMedia({ video: true });
        probe.getTracks().forEach(t => t.stop());

        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoDevices = devices.filter(d =>
            d.kind === 'videoinput' && !/obs/i.test(d.label)
        );

        cameraSelect.innerHTML = '';
        if (videoDevices.length === 0) {
            cameraSelect.innerHTML = '<option value="">未检测到摄像头</option>';
            setAdvicePlaceholder('未检测到摄像头设备，请确认摄像头已连接。');
            return;
        }

        videoDevices.forEach((d, i) => {
            const opt = document.createElement('option');
            opt.value = d.deviceId;
            opt.textContent = d.label || `摄像头 ${i + 1}`;
            cameraSelect.appendChild(opt);
        });

        // 优先使用后置（环境）摄像头
        const backCam = videoDevices.find(d =>
            /back|environment|后置|环境/i.test(d.label)
        );
        const defaultDevice = backCam || videoDevices[videoDevices.length - 1] || videoDevices[0];
        cameraSelect.value = defaultDevice.deviceId;
        await startCameraStream(defaultDevice.deviceId);

    } catch (err) {
        console.error('摄像头访问失败:', err);
        setAdvicePlaceholder('无法访问摄像头，请检查权限设置后刷新页面。');
    }
}

async function startCameraStream(deviceId) {
    if (cameraActive) stopCameraDetection();

    if (videoUrl) {
        URL.revokeObjectURL(videoUrl);
        videoUrl = null;
        webcamVideo.src = '';
        webcamVideo.onended = null;
    }

    if (cameraStream) {
        cameraStream.getTracks().forEach(t => t.stop());
        cameraStream = null;
    }

    cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: deviceId }, width: { ideal: 640 }, height: { ideal: 480 } }
    });
    webcamVideo.srcObject = cameraStream;
    await webcamVideo.play();

    overlayCanvas.width  = webcamVideo.videoWidth;
    overlayCanvas.height = webcamVideo.videoHeight;
    clearCanvas();
    playerWrapper.classList.remove('waiting');
    setAdvicePlaceholder('点击「开始检测」查看家人路况');
}

function loadVideoFile(file) {
    if (cameraActive) stopCameraDetection();

    if (cameraStream) {
        cameraStream.getTracks().forEach(t => t.stop());
        cameraStream = null;
        webcamVideo.srcObject = null;
    }

    if (videoUrl) URL.revokeObjectURL(videoUrl);
    videoUrl = URL.createObjectURL(file);

    webcamVideo.src = videoUrl;
    webcamVideo.loop = false;
    webcamVideo.onloadedmetadata = () => {
        overlayCanvas.width  = webcamVideo.videoWidth;
        overlayCanvas.height = webcamVideo.videoHeight;
        clearCanvas();
    };
    webcamVideo.onended = () => {
        if (cameraActive) {
            stopCameraDetection();
            setAdvicePlaceholder('视频播放完毕，可重新播放或切换摄像头');
        }
    };

    webcamVideo.play();
    playerWrapper.classList.remove('waiting');
    setAdvicePlaceholder('视频已加载，自动开始分析...');
    fileInput.value = '';

    startCameraDetection();
    uploadVideoToBackend(file);
}

async function uploadVideoToBackend(file) {
    const form = new FormData();
    form.append('video', file);
    try {
        await fetch('/api/upload', { method: 'POST', body: form });
        refreshHistory();
    } catch (e) {
        console.error('上传失败:', e);
    }
}

cameraSelect.addEventListener('change', async () => {
    if (!cameraSelect.value) return;
    const wasActive = cameraActive;
    await startCameraStream(cameraSelect.value);
    if (wasActive) startCameraDetection();
});

cameraBtn.addEventListener('click', () => {
    if (!cameraActive) {
        startCameraDetection();
    } else {
        stopCameraDetection();
    }
});

fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (!file) return;
    loadVideoFile(file);
});

// ============================================================
// Start / Stop
// ============================================================
function startCameraDetection() {
    if (!cameraStream && !webcamVideo.src) return;
    cameraActive = true;
    cameraBtn.textContent = '停止检测';
    cameraBtn.classList.add('danger');

    if (webcamVideo.src && webcamVideo.ended) {
        webcamVideo.currentTime = 0;
        webcamVideo.play();
    } else if (webcamVideo.src && webcamVideo.paused) {
        webcamVideo.play();
    }

    startRecording();
    startRenderLoop();
    cameraDetectLoop();
}

function stopCameraDetection() {
    cameraActive = false;
    cameraBtn.textContent = '开始检测';
    cameraBtn.classList.remove('danger', 'paused');

    webcamVideo.pause();
    stopRecording();
    stopRenderLoop();
    clearCanvas();
    resetStatusDisplay();
    setAdvicePlaceholder('检测已停止');
}

// ============================================================
// MediaRecorder — live camera recording
// ============================================================
function startRecording() {
    // Only record live camera streams, not file uploads or replays
    if (!cameraStream) return;

    recordedChunks = [];
    try {
        mediaRecorder = new MediaRecorder(cameraStream, {
            mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
                ? 'video/webm;codecs=vp8'
                : 'video/webm'
        });
    } catch (e) {
        console.warn('MediaRecorder 不支持，会话不会被保存');
        mediaRecorder = null;
        return;
    }

    mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunks.push(e.data);
    };

    mediaRecorder.onstop = () => {
        if (recordedChunks.length === 0) return;
        const blob = new Blob(recordedChunks, { type: 'video/webm' });
        const file = new File([blob], `live_${Date.now()}.webm`, { type: 'video/webm' });
        uploadVideoToBackend(file);
    };

    mediaRecorder.start(1000); // emit data every 1s
}

function stopRecording() {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
        mediaRecorder = null;
    }
}

// ============================================================
// Render loop
// ============================================================
function startRenderLoop() {
    if (detectRenderId) return;
    function loop() {
        renderOverlay();
        detectRenderId = requestAnimationFrame(loop);
    }
    loop();
}

function stopRenderLoop() {
    if (detectRenderId) {
        cancelAnimationFrame(detectRenderId);
        detectRenderId = null;
    }
}

// ============================================================
// History
// ============================================================
let historyPollTimer = null;

function startHistoryPolling(items) {
    const hasPending = items && items.some(it => it.status === 'processing' || it.status === 'pending');
    if (hasPending) {
        if (!historyPollTimer) {
            historyPollTimer = setInterval(refreshHistory, 3000);
        }
    } else {
        stopHistoryPolling();
    }
}

function stopHistoryPolling() {
    if (historyPollTimer) {
        clearInterval(historyPollTimer);
        historyPollTimer = null;
    }
}

historyToggle.addEventListener('click', () => {
    historySection.classList.toggle('open');
    if (historySection.classList.contains('open')) {
        refreshHistory();
    }
});

async function refreshHistory() {
    try {
        const r = await fetch('/api/recordings');
        const data = await r.json();
        historyCount.textContent = data.length;
        renderHistoryList(data);
        startHistoryPolling(data);
    } catch (e) {
        console.error('获取历史记录失败:', e);
    }
}

function renderHistoryList(items) {
    if (!items || items.length === 0) {
        historyList.innerHTML = '<p class="history-empty">暂无历史记录，开始监护或上传视频后将自动保存。</p>';
        return;
    }

    historyList.innerHTML = items.map(item => {
        const statusClass = item.status || 'pending';
        const statusText = { pending: '等待中', processing: '处理中', done: '已完成', error: '失败' }[statusClass] || statusClass;
        const date = (item.created_at || '').slice(0, 16);
        const frames = item.total_frames ? `${item.total_frames} 帧` : '';
        const dur = item.duration ? `${item.duration}s` : '';

        return `
            <div class="history-item" data-id="${item.id}" data-status="${statusClass}">
                <button class="history-item-delete" data-id="${item.id}" title="删除">✕</button>
                <div class="history-item-title" title="${item.filename || ''}">${item.filename || '未知文件'}</div>
                <div class="history-item-meta">
                    ${date}<br>
                    ${frames} ${dur}
                </div>
                <span class="history-item-status ${statusClass}">${statusText}</span>
            </div>
        `;
    }).join('');

    historyList.querySelectorAll('.history-item').forEach(el => {
        el.addEventListener('click', (e) => {
            if (e.target.classList.contains('history-item-delete')) return;
            const id = el.dataset.id;
            const status = el.dataset.status;
            if (status === 'done') {
                window.location.href = `/history?id=${id}`;
            } else if (status === 'processing') {
                alert('该视频仍在处理中，请稍候再试。');
            } else if (status === 'pending') {
                alert('该视频尚未开始处理，请稍候再试。');
            } else if (status === 'error') {
                alert('该视频处理失败，无法回放。');
            }
        });
    });

    historyList.querySelectorAll('.history-item-delete').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const id = btn.dataset.id;
            await fetch(`/api/recordings/${id}`, { method: 'DELETE' });
            refreshHistory();
        });
    });
}

// ============================================================
// Helpers
// ============================================================
function setAdvicePlaceholder(text) {
    adviceText.textContent = text;
    adviceText.classList.add('is-empty');
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// ============================================================
// Init
// ============================================================
speechSynthesis.getVoices();
initCameraPreview();
refreshHistory();

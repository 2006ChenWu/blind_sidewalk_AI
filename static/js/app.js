/**
 * 盲人视觉导航助手 — App shell
 * DOM refs, state, mode switching, upload, camera UI, config panel.
 */

// ============================================================
// DOM refs
// ============================================================
const uploadZone = document.getElementById('uploadZone');
const fileInput = document.getElementById('fileInput');
const selectBtn = document.getElementById('selectBtn');
const playerWrapper = document.getElementById('playerWrapper');
const videoPlayer = document.getElementById('videoPlayer');
const webcamVideo = document.getElementById('webcamVideo');
const overlayCanvas = document.getElementById('overlayCanvas');
const processingBadge = document.getElementById('processingBadge');
const processingText = document.getElementById('processingText');
const videoControls = document.getElementById('videoControls');
const cameraControls = document.getElementById('cameraControls');
const playPauseBtn = document.getElementById('playPauseBtn');
const frameInfo = document.getElementById('frameInfo');
const cameraBtn = document.getElementById('cameraBtn');
const cameraFps = document.getElementById('cameraFps');
const modeBtns = document.querySelectorAll('.mode-btn');

const trafficValue = document.getElementById('trafficValue');
const obstacleValue = document.getElementById('obstacleValue');
const blindPathValue = document.getElementById('blindPathValue');
const adviceText = document.getElementById('adviceText');

// ============================================================
// State
// ============================================================
let currentMode = 'upload';
let detectCache = {};
let currentResult = null;
let pendingDetect = false;
let lastDetectTime = -1;
let detectRenderId = null;
let cameraStream = null;
let cameraActive = false;
let lastAdviceTime = 0;
let lastScenario = '';
let lastAdvice = '';
let tracker = new ObjectTracker();

// ============================================================
// Mode switching
// ============================================================
modeBtns.forEach(btn => {
    btn.addEventListener('click', () => switchMode(btn.dataset.mode));
});

function switchMode(mode) {
    if (mode === currentMode) return;
    currentMode = mode;

    modeBtns.forEach(b => b.classList.toggle('active', b.dataset.mode === mode));

    detectCache = {};
    currentResult = null;
    pendingDetect = false;
    lastDetectTime = -1;
    stopRenderLoop();
    clearCanvas();

    if (mode === 'upload') {
        stopCamera();
        uploadZone.style.display = '';
        playerWrapper.style.display = 'none';
        webcamVideo.style.display = 'none';
        videoPlayer.style.display = '';
        cameraControls.style.display = 'none';
        videoControls.style.display = 'none';
        processingBadge.style.display = 'none';
        videoPlayer.src = '';
        resetStatus();
    } else {
        stopPlayback();
        uploadZone.style.display = 'none';
        playerWrapper.style.display = 'block';
        webcamVideo.style.display = 'block';
        videoPlayer.style.display = 'none';
        cameraControls.style.display = 'flex';
        videoControls.style.display = 'none';
        processingBadge.style.display = 'none';
        resetStatus();
        initCameraPreview();
    }
}

function resetStatus() {
    trafficValue.textContent = '—';
    trafficValue.style.color = '';
    obstacleValue.textContent = '—';
    obstacleValue.style.color = '';
    blindPathValue.textContent = '—';
    blindPathValue.style.color = '';
    adviceText.textContent = currentMode === 'camera' ? '点击"开始实时检测"' : '请上传视频开始分析';
}

// ============================================================
// Upload
// ============================================================
selectBtn.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', handleFile);
uploadZone.addEventListener('dragover', (e) => { e.preventDefault(); uploadZone.classList.add('drag-over'); });
uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('drag-over'));
uploadZone.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadZone.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (file) uploadFile(file);
});

function handleFile() {
    const file = fileInput.files[0];
    if (file) uploadFile(file);
}

async function uploadFile(file) {
    if (!file.type.startsWith('video/')) {
        alert('请选择视频文件');
        return;
    }

    stopRenderLoop();
    detectCache = {};
    currentResult = null;
    pendingDetect = false;
    lastDetectTime = -1;
    lastAdvice = '';
    lastScenario = '';

    uploadZone.style.display = 'none';
    playerWrapper.style.display = 'block';
    processingBadge.style.display = 'flex';
    processingText.textContent = '正在上传...';
    videoControls.style.display = 'none';

    const formData = new FormData();
    formData.append('video', file);

    try {
        const resp = await fetch('/api/upload', { method: 'POST', body: formData });
        const data = await resp.json();
        if (data.error) { alert(data.error); resetUploadUI(); return; }

        videoPlayer.src = data.video_url;
        processingText.textContent = '加载中...';

        videoPlayer.addEventListener('loadedmetadata', () => {
            overlayCanvas.width = videoPlayer.videoWidth;
            overlayCanvas.height = videoPlayer.videoHeight;
            processingBadge.style.display = 'none';
            videoControls.style.display = 'flex';
            clearCanvas();
        }, { once: true });

    } catch (err) {
        alert('上传失败: ' + err.message);
        resetUploadUI();
    }
}

function resetUploadUI() {
    uploadZone.style.display = '';
    playerWrapper.style.display = 'none';
    processingBadge.style.display = 'none';
    videoControls.style.display = 'none';
    videoPlayer.src = '';
}

// ============================================================
// Video playback controls
// ============================================================
playPauseBtn.addEventListener('click', () => {
    if (videoPlayer.paused) {
        videoPlayer.play();
    } else {
        videoPlayer.pause();
    }
});

videoPlayer.addEventListener('play', () => {
    playPauseBtn.textContent = '⏸ 暂停';
    startRenderLoop();
});

videoPlayer.addEventListener('pause', () => {
    playPauseBtn.textContent = '▶ 播放';
    stopRenderLoop();
});

videoPlayer.addEventListener('ended', () => {
    playPauseBtn.textContent = '↻ 重播';
    stopRenderLoop();
});

videoPlayer.addEventListener('seeked', () => {
    pendingDetect = false;
    lastDetectTime = -1;
});

function stopPlayback() {
    if (!videoPlayer.paused) videoPlayer.pause();
    stopRenderLoop();
}

// ============================================================
// Render loop
// ============================================================
function startRenderLoop() {
    if (detectRenderId) return;
    function loop() {
        if (currentMode === 'upload') {
            syncVideoDetection();
        }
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
// Camera UI
// ============================================================
async function initCameraPreview() {
    try {
        cameraStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } }
        });
        webcamVideo.srcObject = cameraStream;
        await webcamVideo.play();

        webcamVideo.addEventListener('loadedmetadata', () => {
            overlayCanvas.width = webcamVideo.videoWidth;
            overlayCanvas.height = webcamVideo.videoHeight;
            clearCanvas();
        }, { once: true });

    } catch (err) {
        alert('摄像头访问失败: ' + err.message);
        switchMode('upload');
    }
}

cameraBtn.addEventListener('click', () => {
    if (cameraActive) {
        stopCameraDetection();
    } else {
        startCameraDetection();
    }
});

function startCameraDetection() {
    if (!cameraStream) return;
    cameraActive = true;
    cameraBtn.textContent = '停止检测';
    cameraBtn.classList.remove('btn-primary');
    cameraBtn.classList.add('btn-danger');

    startRenderLoop();
    cameraDetectLoop();
}

function stopCameraDetection() {
    cameraActive = false;
    cameraBtn.textContent = '开始实时检测';
    cameraBtn.classList.remove('btn-danger');
    cameraBtn.classList.add('btn-primary');
    stopRenderLoop();
    clearCanvas();
    resetStatus();
}

function stopCamera() {
    cameraActive = false;
    if (cameraStream) {
        cameraStream.getTracks().forEach(t => t.stop());
        cameraStream = null;
    }
    webcamVideo.srcObject = null;
}

// ============================================================
// Helpers
// ============================================================
function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function fmtTime(sec) {
    if (!isFinite(sec)) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
}

// ============================================================
// Config panel
// ============================================================
const systemPromptInput = document.getElementById('systemPromptInput');
const savePromptBtn = document.getElementById('savePromptBtn');
const configStatus = document.getElementById('configStatus');

fetch('/api/config')
    .then(r => r.json())
    .then(d => { systemPromptInput.value = d.system_prompt || ''; })
    .catch(() => {});

savePromptBtn.addEventListener('click', async () => {
    const prompt = systemPromptInput.value.trim();
    if (!prompt) return;
    try {
        const resp = await fetch('/api/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ system_prompt: prompt })
        });
        if (resp.ok) {
            configStatus.textContent = '已保存';
            setTimeout(() => { configStatus.textContent = ''; }, 2000);
        }
    } catch (err) {
        configStatus.textContent = '保存失败';
        configStatus.style.color = 'var(--danger)';
    }
});

// ============================================================
// Init
// ============================================================
speechSynthesis.getVoices();

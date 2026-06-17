/**
 * 家属监护面板 — App shell
 * 自动启动摄像头预览，一键开始/停止监护。
 */

// ============================================================
// DOM refs
// ============================================================
const playerWrapper = document.getElementById('playerWrapper');
const webcamVideo  = document.getElementById('webcamVideo');
const overlayCanvas = document.getElementById('overlayCanvas');
const cameraControls = document.getElementById('cameraControls');
const cameraSelect   = document.getElementById('cameraSelect');
const cameraBtn      = document.getElementById('cameraBtn');
const cameraFps      = document.getElementById('cameraFps');

const fileInput    = document.getElementById('fileInput');

const trafficValue   = document.getElementById('trafficValue');
const obstacleValue  = document.getElementById('obstacleValue');
const blindPathValue = document.getElementById('blindPathValue');
const adviceText     = document.getElementById('adviceText');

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
const tracker       = new ObjectTracker();

// ============================================================
// Camera lifecycle
// ============================================================
async function initCameraPreview() {
    try {
        // 先请求权限以获取设备列表（部分浏览器需要先 getUserMedia 才能拿到 label）
        const probe = await navigator.mediaDevices.getUserMedia({ video: true });
        probe.getTracks().forEach(t => t.stop());

        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoDevices = devices.filter(d =>
            d.kind === 'videoinput' && !/obs/i.test(d.label)
        );

        cameraSelect.innerHTML = '';
        if (videoDevices.length === 0) {
            cameraSelect.innerHTML = '<option value="">未检测到摄像头</option>';
            adviceText.textContent = '未检测到摄像头设备，请确认摄像头已连接。';
            return;
        }

        videoDevices.forEach((d, i) => {
            const opt = document.createElement('option');
            opt.value = d.deviceId;
            opt.textContent = d.label || `摄像头 ${i + 1}`;
            cameraSelect.appendChild(opt);
        });

        // 默认启动第一个摄像头
        await startCameraStream(videoDevices[0].deviceId);

    } catch (err) {
        console.error('摄像头访问失败:', err);
        adviceText.textContent = '无法访问摄像头，请检查权限设置后刷新页面。';
    }
}

async function startCameraStream(deviceId) {
    // 如果正在监护中，先停掉
    if (cameraActive) stopCameraDetection();

    // 清理已上传的视频文件
    if (videoUrl) {
        URL.revokeObjectURL(videoUrl);
        videoUrl = null;
        webcamVideo.src = '';
        webcamVideo.onended = null;
    }

    // 释放旧流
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
    adviceText.textContent = '点击「开始监护」查看家人路况';
}

function loadVideoFile(file) {
    // 停掉当前监护
    if (cameraActive) stopCameraDetection();

    // 释放摄像头
    if (cameraStream) {
        cameraStream.getTracks().forEach(t => t.stop());
        cameraStream = null;
        webcamVideo.srcObject = null;
    }

    // 清理旧文件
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
            adviceText.textContent = '视频播放完毕，可重新播放或切换摄像头';
        }
    };

    webcamVideo.play();
    playerWrapper.classList.remove('waiting');
    adviceText.textContent = '视频已加载，自动开始分析...';
    fileInput.value = '';

    // 自动开始分析
    startCameraDetection();
}

// 切换摄像头
cameraSelect.addEventListener('change', async () => {
    if (!cameraSelect.value) return;
    const wasActive = cameraActive;
    await startCameraStream(cameraSelect.value);
    if (wasActive) {
        startCameraDetection();
    }
});

cameraBtn.addEventListener('click', () => {
    if (cameraActive) {
        stopCameraDetection();
    } else {
        startCameraDetection();
    }
});

fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (!file) return;
    loadVideoFile(file);
});

function startCameraDetection() {
    if (!cameraStream && !webcamVideo.src) return;
    cameraActive = true;
    cameraBtn.textContent = '停止监护';
    cameraBtn.classList.add('danger');

    // 如果是上传的视频且已结束，从头播放
    if (webcamVideo.src && (webcamVideo.ended || webcamVideo.paused)) {
        webcamVideo.currentTime = 0;
        webcamVideo.play();
    }

    startRenderLoop();
    cameraDetectLoop();
}

function stopCameraDetection() {
    cameraActive = false;
    cameraBtn.textContent = '开始监护';
    cameraBtn.classList.remove('danger');
    stopRenderLoop();
    clearCanvas();
    trafficValue.textContent = '—';
    trafficValue.style.color = '';
    obstacleValue.textContent = '—';
    obstacleValue.style.color = '';
    blindPathValue.textContent = '—';
    blindPathValue.style.color = '';
    adviceText.textContent = '监护已暂停';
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
// Helpers
// ============================================================
function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// ============================================================
// Init — auto-start camera preview on page load
// ============================================================
speechSynthesis.getVoices();
initCameraPreview();

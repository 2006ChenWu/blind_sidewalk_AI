/**
 * 历史回放页面 — 独立逻辑
 */

const replayVideo   = document.getElementById('replayVideo');
const replayCanvas  = document.getElementById('replayCanvas');
const replayBtn     = document.getElementById('replayBtn');
const replayInfo    = document.getElementById('replayInfo');
const historyGrid   = document.getElementById('historyGrid');
const rAdviceText   = document.getElementById('rAdviceText');

const rTrafficValue   = document.getElementById('rTrafficValue');
const rObstacleValue  = document.getElementById('rObstacleValue');
const rBlindValue     = document.getElementById('rBlindValue');

let currentResult  = null;
let replayActive   = false;
let replayFrames   = {};
let replayFps      = 30;
let currentRecId   = null;
let renderLoopId   = null;

// ============================================================
// Load recording list
// ============================================================
async function loadRecordings() {
    try {
        const r = await fetch('/api/recordings');
        const data = await r.json();
        renderGrid(data);
        startPolling(data);
    } catch (e) {
        console.error('获取历史记录失败:', e);
    }
}

let pollTimer = null;
function startPolling(items) {
    const hasPending = items && items.some(it => it.status === 'processing' || it.status === 'pending');
    if (hasPending && !pollTimer) {
        pollTimer = setInterval(loadRecordings, 3000);
    } else if (!hasPending && pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
}

function renderGrid(items) {
    if (!items || items.length === 0) {
        historyGrid.innerHTML = '<p class="history-empty">暂无录像</p>';
        return;
    }

    historyGrid.innerHTML = items.map(item => {
        const statusClass = item.status || 'pending';
        const statusText = { pending: '等待中', processing: '处理中', done: '已完成', error: '失败' }[statusClass] || statusClass;
        const date = (item.created_at || '').slice(0, 16);
        const frames = item.total_frames ? `${item.total_frames} 帧` : '';
        const dur = item.duration ? `${item.duration}s` : '';
        const activeClass = item.id === currentRecId ? ' active' : '';

        return `
            <div class="history-item${activeClass}" data-id="${item.id}" data-status="${statusClass}">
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

    // Click: load recording
    historyGrid.querySelectorAll('.history-item').forEach(el => {
        el.addEventListener('click', (e) => {
            if (e.target.classList.contains('history-item-delete')) return;
            const id = parseInt(el.dataset.id);
            const status = el.dataset.status;
            if (status === 'done') {
                loadReplay(id);
            } else if (status === 'processing') {
                alert('该视频仍在处理中，请稍候再试。');
            } else if (status === 'pending') {
                alert('该视频尚未开始处理，请稍候再试。');
            } else if (status === 'error') {
                alert('该视频处理失败，无法回放。');
            }
        });
    });

    // Delete
    historyGrid.querySelectorAll('.history-item-delete').forEach(btn => {
        btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            const id = btn.dataset.id;
            await fetch(`/api/recordings/${id}`, { method: 'DELETE' });
            if (parseInt(id) === currentRecId) resetPlayer();
            loadRecordings();
        });
    });
}

// ============================================================
// Replay
// ============================================================
async function loadReplay(recId) {
    resetPlayer();
    currentRecId = recId;

    // Fetch detection frames
    replayFrames = {};
    try {
        const r = await fetch(`/api/recordings/${recId}/frames`);
        const data = await r.json();
        replayFps = data.fps || 30;
        for (const f of data.frames) {
            replayFrames[f.frame_index] = JSON.parse(f.result);
        }
        replayInfo.textContent = `${data.total_frames || 0} 帧 · ${replayFps} fps`;
    } catch (e) {
        console.error('获取检测数据失败:', e);
        replayInfo.textContent = '加载失败';
        return;
    }

    // Set up video
    replayVideo.src = `/api/recordings/${recId}/video`;
    replayVideo.loop = false;
    replayVideo.onloadedmetadata = () => {
        replayCanvas.width  = replayVideo.videoWidth;
        replayCanvas.height = replayVideo.videoHeight;
        clearReplayCanvas();
    };
    replayVideo.onended = () => {
        replayActive = false;
        currentResult = null;
        replayBtn.textContent = '▶ 播放';
        replayBtn.disabled = false;
        clearReplayCanvas();
        rAdviceText.textContent = '回放完毕';
        rAdviceText.classList.add('is-empty');
    };

    replayVideo.play();
    replayActive = true;
    replayBtn.textContent = '⏸ 暂停';
    replayBtn.disabled = false;
    rAdviceText.textContent = '正在回放...';
    rAdviceText.classList.remove('is-empty');
    startReplayRenderLoop();
    renderGrid(await fetch('/api/recordings').then(r => r.json()));
}

function resetPlayer() {
    replayActive = false;
    currentRecId = null;
    replayFrames = {};
    currentResult = null;
    replayVideo.onended = null;
    replayVideo.src = '';
    replayVideo.srcObject = null;
    stopReplayRenderLoop();
    clearReplayCanvas();
    replayBtn.textContent = '▶ 播放';
    replayBtn.disabled = true;
    replayInfo.textContent = '';
    rTrafficValue.textContent = '—';
    rTrafficValue.style.color = '';
    rObstacleValue.textContent = '—';
    rObstacleValue.style.color = '';
    rBlindValue.textContent = '—';
    rBlindValue.style.color = '';
    rAdviceText.textContent = '选择录像开始回放';
    rAdviceText.classList.add('is-empty');
}

// Play/pause button
replayBtn.addEventListener('click', () => {
    if (!currentRecId) return;
    if (replayActive) {
        replayVideo.pause();
        replayActive = false;
        replayBtn.textContent = '▶ 播放';
    } else {
        replayVideo.play();
        replayActive = true;
        replayBtn.textContent = '⏸ 暂停';
    }
});

// ============================================================
// Render loop for replay overlay
// ============================================================
function startReplayRenderLoop() {
    if (renderLoopId) return;
    function loop() {
        if (replayActive && replayVideo.currentTime !== undefined && replayVideo.readyState >= 2) {
            const frameIdx = Math.floor(replayVideo.currentTime * replayFps);
            currentResult = replayFrames[frameIdx] || null;
            renderReplayOverlay();
        }
        renderLoopId = requestAnimationFrame(loop);
    }
    loop();
}

function stopReplayRenderLoop() {
    if (renderLoopId) {
        cancelAnimationFrame(renderLoopId);
        renderLoopId = null;
    }
}

function clearReplayCanvas() {
    if (!replayCanvas.width || !replayCanvas.height) return;
    replayCanvas.getContext('2d').clearRect(0, 0, replayCanvas.width, replayCanvas.height);
}

// ============================================================
// Overlay rendering (same logic as render.js, adapted for replay)
// ============================================================
function renderReplayOverlay() {
    if (!currentResult) return;
    if (!replayCanvas.width || !replayCanvas.height) return;

    const ctx = replayCanvas.getContext('2d');
    const vw = currentResult.width || replayCanvas.width;
    const vh = currentResult.height || replayCanvas.height;
    const cw = replayCanvas.width;
    const ch = replayCanvas.height;
    const sx = cw / vw;
    const sy = ch / vh;

    ctx.clearRect(0, 0, cw, ch);

    // Blind path
    if (currentResult.tactile?.contours) {
        for (const pts of currentResult.tactile.contours) {
            if (pts.length < 2) continue;
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const [px, py] of pts) {
                if (px < minX) minX = px; if (py < minY) minY = py;
                if (px > maxX) maxX = px; if (py > maxY) maxY = py;
            }
            drawRoundedBox(ctx, minX, minY, maxX, maxY, sx, sy,
                'rgba(0, 220, 100, 0.85)', 'rgba(0, 220, 100, 0.06)');
            drawLabelBadge(ctx, minX * sx, minY * sy, '盲道', 'rgba(0, 200, 80, 0.9)');
        }
    }

    // Obstacles
    if (currentResult.obstacles?.boxes) {
        for (let i = 0; i < currentResult.obstacles.boxes.length; i++) {
            const [x1, y1, x2, y2] = currentResult.obstacles.boxes[i];
            drawRoundedBox(ctx, x1, y1, x2, y2, sx, sy,
                'rgba(239, 68, 68, 0.85)', 'rgba(239, 68, 68, 0.06)');
            const label = currentResult.obstacles.labels[i];
            if (label) drawLabelBadge(ctx, x1 * sx, y1 * sy, label, 'rgba(239, 68, 68, 0.9)');
        }
    }

    // Traffic lights
    if (currentResult.traffic?.boxes) {
        for (let i = 0; i < currentResult.traffic.boxes.length; i++) {
            const [x1, y1, x2, y2] = currentResult.traffic.boxes[i];
            drawRoundedBox(ctx, x1, y1, x2, y2, sx, sy,
                'rgba(234, 179, 8, 0.85)', 'rgba(234, 179, 8, 0.06)');
            const label = currentResult.traffic.labels[i];
            if (label) drawLabelBadge(ctx, x1 * sx, y1 * sy, label, 'rgba(234, 179, 8, 0.9)');
        }
    }

    updateReplayStatus(currentResult);
}

function updateReplayStatus(r) {
    if (r.traffic) {
        const s = r.traffic.status;
        rTrafficValue.textContent = s;
        if (s.includes('红')) {
            rTrafficValue.style.color = '#dc2626';
        } else if (s.includes('绿')) {
            rTrafficValue.style.color = '#16a34a';
        } else if (s.includes('黄')) {
            rTrafficValue.style.color = '#ca8a04';
        } else {
            rTrafficValue.style.color = '#64748b';
        }
    }
    if (r.obstacles) {
        const count = r.obstacles.boxes?.length || 0;
        if (r.obstacles.has_obstacle && count > 0) {
            rObstacleValue.textContent = `检测到 ${count} 个`;
            rObstacleValue.style.color = '#dc2626';
        } else {
            rObstacleValue.textContent = '前方安全';
            rObstacleValue.style.color = '#16a34a';
        }
    }
    if (r.tactile) {
        if (r.tactile.contours?.length > 0) {
            rBlindValue.textContent = '已识别';
            rBlindValue.style.color = '#16a34a';
        } else {
            rBlindValue.textContent = '未检测到';
            rBlindValue.style.color = '#94a3b8';
        }
    }
}

// ============================================================
// Init — check URL param for auto-load
// ============================================================
const urlParams = new URLSearchParams(window.location.search);
const autoLoadId = urlParams.get('id');

(async function init() {
    await loadRecordings();
    if (autoLoadId) {
        loadReplay(parseInt(autoLoadId));
    }
})();

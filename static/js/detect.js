/**
 * Detection pipeline — send frames to /api/detect, build rich scenario, call /api/advice.
 */

// ---- Spatial helpers ----

function hPosition(x, w) {
    const r = x / w;
    if (r < 0.20) return '左侧';
    if (r < 0.38) return '偏左';
    if (r < 0.62) return '正前方';
    if (r < 0.80) return '偏右';
    return '右侧';
}

function estimateDepth(box, h) {
    const bottom = Math.max(box[1], box[3]);
    const boxH = box[3] - box[1];
    const br = bottom / h;
    const sr = boxH / h;
    if (br > 0.80 || sr > 0.30) return ['很近', '约1-2米'];
    if (br > 0.60 || sr > 0.15) return ['近处', '约2-4米'];
    if (br > 0.40 || sr > 0.07) return ['中等距离', '约4-8米'];
    return ['远处', '约8米以外'];
}

function describeBoxPosition(box, w, h) {
    const cx = (box[0] + box[2]) / 2;
    const cy = (box[1] + box[3]) / 2;
    return `${hPosition(cx, w)}${estimateDepth(box, h)[0]}`;
}

function describeContoursPosition(contours, w) {
    let cx = 0, n = 0;
    for (const pts of contours) {
        for (const [px] of pts) { cx += px; n++; }
    }
    if (!n) return '未知';
    cx /= n;
    const r = cx / w;
    if (r < 0.30) return '左侧';
    if (r < 0.45) return '偏左侧';
    if (r < 0.55) return '中央';
    if (r < 0.70) return '偏右侧';
    return '右侧';
}

// ---- Scenario builder ----

function buildScenario(result) {
    const w = result.width || 640;
    const h = result.height || 480;
    const parts = [];

    // Traffic light
    parts.push(`红绿灯：${result.traffic?.status || '未知'}`);

    // Blind path
    if (result.tactile?.contours?.length > 0) {
        parts.push(`盲道位于画面${describeContoursPosition(result.tactile.contours, w)}`);
    } else {
        parts.push('画面中未检测到盲道');
    }

    // Obstacles with tracking + depth
    const tracked = result._tracked;
    if (tracked && tracked.length > 0) {
        const items = [];
        for (const t of tracked) {
            const depth = estimateDepth(t.box, h);
            let desc = `${describeBoxPosition(t.box, w, h)}有${t.label}（${depth[1]}）`;
            if (t.established && t.vy > 4) desc += '，正在靠近';
            else if (t.established && t.vy < -4) desc += '，正在远离';
            items.push(desc);
        }
        parts.push(`障碍物：${items.join('；')}`);
    } else {
        parts.push('无障碍物');
    }

    return parts.join('。');
}

// ---- Sync video detection (called from render loop) ----

function syncVideoDetection() {
    if (!videoPlayer.videoWidth || videoPlayer.paused) return;

    const now = videoPlayer.currentTime;
    if (now < 0) return;

    const key = (Math.round(now / 0.15) * 0.15).toFixed(2);

    if (detectCache[key]) {
        if (currentResult !== detectCache[key]) currentResult = detectCache[key];
        return;
    }

    if (pendingDetect) return;
    if (lastDetectTime >= 0 && (now - lastDetectTime) < 0.12) return;

    pendingDetect = true;
    lastDetectTime = now;

    const base64 = captureFrame(videoPlayer);

    fetch('/api/detect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: base64 })
    })
    .then(r => r.json())
    .then(data => {
        if (!data.error) {
            // Run tracker
            const detections = [];
            if (data.obstacles?.boxes) {
                for (let i = 0; i < data.obstacles.boxes.length; i++) {
                    detections.push({
                        box: data.obstacles.boxes[i],
                        label: data.obstacles.labels[i]?.split(' ')[0] || '物体'
                    });
                }
            }
            data._tracked = tracker.update(detections);

            detectCache[key] = data;
            currentResult = data;
            checkAdvice(data);
        }
    })
    .catch(() => {})
    .finally(() => { pendingDetect = false; });
}

// ---- Camera detection loop ----

async function cameraDetectLoop() {
    while (cameraActive) {
        if (!webcamVideo.videoWidth) { await sleep(100); continue; }

        const base64 = captureFrame(webcamVideo);

        try {
            const resp = await fetch('/api/detect', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ image: base64 })
            });
            const data = await resp.json();
            if (!data.error) {
                const detections = [];
                if (data.obstacles?.boxes) {
                    for (let i = 0; i < data.obstacles.boxes.length; i++) {
                        detections.push({
                            box: data.obstacles.boxes[i],
                            label: data.obstacles.labels[i]?.split(' ')[0] || '物体'
                        });
                    }
                }
                data._tracked = tracker.update(detections);
                currentResult = data;
                checkAdvice(data);
            }
        } catch (err) { /* retry next iteration */ }
    }
}

// ---- Advice ----

function checkAdvice(result) {
    const scenario = buildScenario(result);

    if (scenario === lastScenario) {
        console.log('[Advice] 场景未变, 跳过');
        return;
    }
    if (Date.now() - lastAdviceTime < 3000) {
        console.log('[Advice] 距上次不足3秒, 跳过');
        return;
    }

    lastScenario = scenario;
    lastAdviceTime = Date.now();
    console.log('[Advice] 请求 API, 场景:', scenario);

    fetch('/api/advice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario })
    })
    .then(r => r.json())
    .then(d => {
        console.log('[Advice] API 返回:', d);
        if (d.advice && d.advice !== lastAdvice) {
            lastAdvice = d.advice;
            adviceText.textContent = d.advice;
            speak(d.advice);
        } else {
            console.log('[Advice] advice 为空或未变化, 不播报');
        }
    })
    .catch(err => {
        console.error('[Advice] 请求失败:', err);
    });
}

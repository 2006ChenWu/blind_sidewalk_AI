/**
 * Canvas overlay rendering — detection boxes, labels, status panel.
 */

function clearCanvas() {
    if (!overlayCanvas.width || !overlayCanvas.height) return;
    overlayCanvas.getContext('2d').clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
}

function renderOverlay() {
    if (!currentResult) return;
    if (!overlayCanvas.width || !overlayCanvas.height) return;

    const ctx = overlayCanvas.getContext('2d');
    const vw = currentResult.width || overlayCanvas.width;
    const vh = currentResult.height || overlayCanvas.height;
    const cw = overlayCanvas.width;
    const ch = overlayCanvas.height;
    const sx = cw / vw;
    const sy = ch / vh;

    ctx.clearRect(0, 0, cw, ch);

    // Blind path — green rounded boxes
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

    // Obstacles — red rounded boxes (with tracking ID for stability)
    const tracked = currentResult._tracked;
    if (currentResult.obstacles?.boxes) {
        for (let i = 0; i < currentResult.obstacles.boxes.length; i++) {
            const [x1, y1, x2, y2] = currentResult.obstacles.boxes[i];
            drawRoundedBox(ctx, x1, y1, x2, y2, sx, sy,
                'rgba(239, 68, 68, 0.85)', 'rgba(239, 68, 68, 0.06)');
            const label = currentResult.obstacles.labels[i];
            // Append movement hint from tracker
            let extra = '';
            if (tracked && tracked[i] && tracked[i].established) {
                if (tracked[i].vy > 4) extra = ' ↓';
                else if (tracked[i].vy < -4) extra = ' ↑';
            }
            if (label) drawLabelBadge(ctx, x1 * sx, y1 * sy, label + extra, 'rgba(239, 68, 68, 0.9)');
        }
    }

    // Traffic lights — amber rounded boxes
    if (currentResult.traffic?.boxes) {
        for (let i = 0; i < currentResult.traffic.boxes.length; i++) {
            const [x1, y1, x2, y2] = currentResult.traffic.boxes[i];
            drawRoundedBox(ctx, x1, y1, x2, y2, sx, sy,
                'rgba(234, 179, 8, 0.85)', 'rgba(234, 179, 8, 0.06)');
            const label = currentResult.traffic.labels[i];
            if (label) drawLabelBadge(ctx, x1 * sx, y1 * sy, label, 'rgba(234, 179, 8, 0.9)');
        }
    }

    updateStatus(currentResult);

    if (currentMode === 'upload') {
        frameInfo.textContent = `${fmtTime(videoPlayer.currentTime)} / ${fmtTime(videoPlayer.duration)}  (${currentResult.infer_ms || 0}ms)`;
    } else {
        cameraFps.textContent = `${currentResult.infer_ms || 0}ms`;
    }
}

// ---- Drawing helpers ----

function drawContours(ctx, contours, sx, sy, color) {
    if (!contours || !contours.length) return;
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    for (const pts of contours) {
        if (pts.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(pts[0][0] * sx, pts[0][1] * sy);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] * sx, pts[i][1] * sy);
        ctx.closePath();
        ctx.stroke();
    }
    ctx.restore();
}

function drawLabelBadge(ctx, x, y, text, bgColor) {
    ctx.font = '12px "Microsoft YaHei", sans-serif';
    const m = ctx.measureText(text);
    const bw = m.width + 10, bh = 18;
    const bx = x, by = y - bh - 2 > 0 ? y - bh - 2 : y + 2;
    ctx.fillStyle = bgColor;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 4);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, bx + 5, by + bh / 2);
}

function drawRoundedBox(ctx, x1, y1, x2, y2, sx, sy, strokeColor, fillColor) {
    const rx = x1 * sx, ry = y1 * sy;
    const rw = (x2 - x1) * sx, rh = (y2 - y1) * sy;
    if (rw < 4 || rh < 4) return;
    const r = 6;
    ctx.beginPath();
    ctx.moveTo(rx + r, ry);
    ctx.lineTo(rx + rw - r, ry);
    ctx.arcTo(rx + rw, ry, rx + rw, ry + r, r);
    ctx.lineTo(rx + rw, ry + rh - r);
    ctx.arcTo(rx + rw, ry + rh, rx + rw - r, ry + rh, r);
    ctx.lineTo(rx + r, ry + rh);
    ctx.arcTo(rx, ry + rh, rx, ry + rh - r, r);
    ctx.lineTo(rx, ry + r);
    ctx.arcTo(rx, ry, rx + r, ry, r);
    ctx.closePath();
    if (fillColor) { ctx.fillStyle = fillColor; ctx.fill(); }
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2;
    ctx.stroke();
}

// ---- Status panel ----

function updateStatus(r) {
    if (r.traffic) {
        const s = r.traffic.status;
        trafficValue.textContent = s;
        trafficValue.style.color = s.includes('红') ? '#ef4444' : s.includes('绿') ? '#22c55e' : '#eab308';
    }
    if (r.obstacles) {
        obstacleValue.textContent = r.obstacles.has_obstacle
            ? `⚠ ${r.obstacles.boxes.length} 个障碍物`
            : '✓ 无障碍物';
        obstacleValue.style.color = r.obstacles.has_obstacle ? '#ef4444' : '#22c55e';
    }
    if (r.tactile) {
        blindPathValue.textContent = r.tactile.contours?.length > 0 ? '✓ 已检测' : '未检测到';
        blindPathValue.style.color = r.tactile.contours?.length > 0 ? '#22c55e' : '#94a3b8';
    }
}

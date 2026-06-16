# -*- coding: utf-8 -*-
import time
import cv2
import numpy as np
from concurrent.futures import ThreadPoolExecutor

from .deepseek import call_deepseek


def catmull_rom_smooth(points, num_points=80):
    """Closed-contour Catmull-Rom spline interpolation — produces smooth curves."""
    pts = np.array(points, dtype=np.float32)
    n = len(pts)
    if n < 4:
        return pts.tolist()
    padded = np.vstack([pts[-1:], pts, pts[:2]])
    result = []
    seg_pts = max(3, num_points // n)
    for i in range(n):
        p0, p1, p2, p3 = padded[i], padded[i + 1], padded[i + 2], padded[i + 3]
        for t in np.linspace(0, 1, seg_pts, endpoint=False):
            t2, t3 = t * t, t * t * t
            pt = 0.5 * (
                (2 * p1)
                + (-p0 + p2) * t
                + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
                + (-p0 + 3 * p1 - 3 * p2 + p3) * t3
            )
            result.append(pt)
    return np.array(result).tolist()


def contours_from_mask(r_mask, img_shape, epsilon=1.5, smooth=True):
    mask_np = r_mask.cpu().numpy()
    mask_scaled = cv2.resize(mask_np, (img_shape[1], img_shape[0]))
    _, binary = cv2.threshold(mask_scaled, 0.5, 255, cv2.THRESH_BINARY)
    binary = binary.astype(np.uint8)
    raw, _ = cv2.findContours(binary, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    simplified = []
    for cnt in raw:
        if len(cnt) < 4:
            continue
        approx = cv2.approxPolyDP(cnt, epsilon, True)
        pts = approx.reshape(-1, 2)
        if smooth and len(pts) >= 4:
            simplified.append(catmull_rom_smooth(pts.tolist()))
        else:
            simplified.append(pts.tolist())
    return simplified


def process_video(video_id, processing, processing_lock, models, executor):
    """离线批量处理视频（保留，当前实时模式不使用此函数）"""
    task = processing.get(video_id)
    if not task:
        return

    cap = cv2.VideoCapture(task['video_path'])
    if not cap.isOpened():
        with processing_lock:
            task['status'] = 'error'
        return

    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    with processing_lock:
        task['fps'] = fps
        task['total_frames'] = total

    IMGSZ = 192
    frame_idx = 0
    last_scenario = ''
    last_api_time = 0
    last_advice = ''
    pending_advice = None

    model_traffic = models['traffic_light']
    model_obstacle = models['obstacle']
    model_blind = models['blind_path']

    while True:
        ok, frame = cap.read()
        if not ok:
            break

        h, w = frame.shape[:2]
        t0 = time.time()

        try:
            f_traffic = executor.submit(model_traffic, frame, imgsz=IMGSZ, half=True, verbose=False)
            f_obstacle = executor.submit(model_obstacle, frame, imgsz=IMGSZ, half=True, verbose=False)
            f_blind = executor.submit(model_blind, frame, imgsz=IMGSZ, half=True, verbose=False)

            r_traffic = f_traffic.result()
            r_obstacle = f_obstacle.result()
            r_blind = f_blind.result()
        except Exception as e:
            print(f'[推理] frame {frame_idx} error: {e}')
            frame_idx += 1
            continue

        # --- Traffic light ---
        t_status = '未知'
        t_boxes, t_labels = [], []
        for r in r_traffic:
            if r.boxes is not None and len(r.boxes) > 0:
                cls = int(r.boxes.cls[0])
                t_status = {0: '红灯，停止', 1: '绿灯，通行', 2: '黄灯，注意'}.get(cls, '未知')
                bx = r.boxes.xyxy.cpu().numpy()
                cf = r.boxes.conf.cpu().numpy()
                ci = r.boxes.cls.cpu().numpy().astype(int)
                for i in range(len(bx)):
                    t_boxes.append(bx[i][:4].tolist())
                    t_labels.append(f"{model_traffic.names.get(ci[i], '?')} {cf[i]:.2f}")
                break

        # --- Obstacles ---
        has_obs = False
        o_boxes, o_labels = [], []
        if r_obstacle[0].boxes is not None and len(r_obstacle[0].boxes) > 0:
            has_obs = True
            bx = r_obstacle[0].boxes.xyxy.cpu().numpy()
            cf = r_obstacle[0].boxes.conf.cpu().numpy()
            ci = r_obstacle[0].boxes.cls.cpu().numpy().astype(int)
            for i in range(len(bx)):
                o_boxes.append(bx[i][:4].tolist())
                o_labels.append(f"{model_obstacle.names.get(ci[i], '?')} {cf[i]:.2f}")

        # --- Blind path ---
        all_contours = []
        if r_blind[0].masks is not None:
            for mask in r_blind[0].masks.data:
                all_contours.extend(contours_from_mask(mask, (h, w)))

        # --- DeepSeek advice ---
        scenario = f"红绿灯：{t_status}，{'有障碍物' if has_obs else '无障碍物'}"
        now = time.time()
        if pending_advice is not None and pending_advice.done():
            result_advice = pending_advice.result()
            if result_advice:
                last_advice = result_advice
            pending_advice = None
        advice = last_advice
        if scenario != last_scenario and (now - last_api_time) > 3:
            last_scenario = scenario
            last_api_time = now
            pending_advice = executor.submit(call_deepseek, scenario)

        result = {
            'frame': frame_idx,
            'total_frames': total,
            'timestamp': frame_idx / fps,
            'fps': fps,
            'width': w,
            'height': h,
            'traffic': {'status': t_status, 'boxes': t_boxes, 'labels': t_labels},
            'obstacles': {'has_obstacle': has_obs, 'boxes': o_boxes, 'labels': o_labels},
            'tactile': {'contours': all_contours},
            'advice': advice,
            'infer_ms': round((time.time() - t0) * 1000),
        }

        with processing_lock:
            task['results'].append(result)
            task['processed_frames'] = frame_idx + 1

        frame_idx += 1

    cap.release()
    with processing_lock:
        task['status'] = 'done'
        task['processed_frames'] = frame_idx
    print(f'[完成] {video_id} — {frame_idx} 帧')

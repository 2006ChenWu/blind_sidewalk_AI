# -*- coding: utf-8 -*-
"""Background video processing — run detection on every frame, save results to DB."""
import json
import cv2
import numpy as np
from .pipeline import contours_from_mask
from .database import update_recording, save_detection_frames

IMGSZ = 192


def _serialize_boxes(boxes_xyxy, labels, names_dict):
    """Convert YOLO output tensors to plain lists."""
    out_boxes, out_labels = [], []
    if boxes_xyxy is not None and len(boxes_xyxy) > 0:
        bx = boxes_xyxy.cpu().numpy()
        for i in range(len(bx)):
            out_boxes.append([round(v, 1) for v in bx[i][:4].tolist()])
        if labels is not None and names_dict:
            for i in range(len(bx)):
                cls_id = labels[i] if isinstance(labels[i], (int, float)) else labels[i].item()
                out_labels.append(names_dict.get(int(cls_id), '?'))
    return out_boxes, out_labels


def process_video_file(video_id, video_path, models, executor):
    """Process a video: detect every frame, save results to detection_frames table."""

    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        update_recording(video_id, status='error')
        return

    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    update_recording(video_id, status='processing', fps=fps, total_frames=total,
                     width=width, height=height)

    model_traffic = models['traffic_light']
    model_obstacle = models['obstacle']
    model_blind = models['blind_path']

    frame_idx = 0
    last_summary = {}
    all_frames = []

    while True:
        ok, frame = cap.read()
        if not ok:
            break

        try:
            r_traffic = model_traffic(frame, imgsz=IMGSZ, half=True, verbose=False)
            r_obstacle = model_obstacle(frame, imgsz=IMGSZ, half=True, verbose=False)
            r_blind = model_blind(frame, imgsz=IMGSZ, half=True, verbose=False)

            # Traffic light
            t_status = '未知'
            t_boxes, t_labels = [], []
            for r in r_traffic:
                if r.boxes is not None and len(r.boxes) > 0:
                    cls = int(r.boxes.cls[0])
                    t_status = {0: '红灯，停止', 1: '绿灯，通行', 2: '黄灯，注意'}.get(cls, '未知')
                    t_boxes, t_labels = _serialize_boxes(
                        r.boxes.xyxy, r.boxes.cls.cpu().numpy().astype(int), model_traffic.names)
                    break

            # Obstacles
            has_obs = False
            o_boxes, o_labels = [], []
            if r_obstacle[0].boxes is not None and len(r_obstacle[0].boxes) > 0:
                has_obs = True
                o_boxes, o_labels = _serialize_boxes(
                    r_obstacle[0].boxes.xyxy, r_obstacle[0].boxes.cls.cpu().numpy().astype(int),
                    model_obstacle.names)

            # Blind path
            all_contours = []
            if r_blind[0].masks is not None:
                for mask in r_blind[0].masks.data:
                    all_contours.extend(contours_from_mask(mask, (height, width)))

            result = {
                'width': width,
                'height': height,
                'traffic': {'status': t_status, 'boxes': t_boxes, 'labels': t_labels},
                'obstacles': {'has_obstacle': has_obs, 'boxes': o_boxes, 'labels': o_labels},
                'tactile': {'contours': all_contours},
            }

            all_frames.append({
                'frame_index': frame_idx,
                'result': json.dumps(result, ensure_ascii=False),
            })

            last_summary = {
                'traffic': t_status,
                'obstacles': len(o_boxes),
                'blind_path': len(all_contours) > 0,
            }
        except Exception:
            pass

        frame_idx += 1

    cap.release()

    # Save all frames to DB
    if all_frames:
        save_detection_frames(video_id, all_frames)

    duration = frame_idx / fps if fps else 0
    update_recording(
        video_id,
        duration=round(duration, 1),
        total_frames=frame_idx,
        status='done',
        summary=json.dumps(last_summary, ensure_ascii=False),
    )
    print(f'[处理完成] recording {video_id}: {frame_idx} frames saved to DB')

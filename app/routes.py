# -*- coding: utf-8 -*-
import json
import time
import uuid
import base64
import threading
import cv2
import numpy as np
from pathlib import Path
from flask import render_template, request, jsonify, Response, send_from_directory, current_app

from . import config
from .pipeline import contours_from_mask, process_video
from .deepseek import call_deepseek
from .database import create_recording, get_recordings, get_recording, delete_recording, update_recording, get_detection_frames
from .video_processor import process_video_file


def register_routes(app):
    processing = {}
    processing_lock = threading.Lock()

    @app.route('/')
    def index():
        return render_template('index.html')

    @app.route('/history')
    def history_page():
        return render_template('history.html')

    @app.route('/api/upload', methods=['POST'])
    def upload_video():
        f = request.files.get('video')
        if not f or f.filename == '':
            return jsonify({'error': '未收到视频文件'}), 400

        video_id = uuid.uuid4().hex[:12]
        orig_name = Path(f.filename).name
        ext = Path(f.filename).suffix or '.mp4'
        filename = f'{video_id}{ext}'
        filepath = config.UPLOAD_DIR / filename
        f.save(str(filepath))

        rec_id = create_recording(orig_name, str(filepath))
        executor = current_app.config['infer_executor']
        models = current_app.config['models']
        executor.submit(process_video_file, rec_id, str(filepath), models, executor)

        return jsonify({
            'video_id': video_id,
            'recording_id': rec_id,
            'video_url': f'/uploads/{filename}',
        })

    @app.route('/api/stream/<video_id>')
    def stream_results(video_id):
        def generate():
            sent_idx = -1
            while True:
                with processing_lock:
                    task = processing.get(video_id)
                if not task:
                    break

                results = task['results']
                while sent_idx + 1 < len(results):
                    sent_idx += 1
                    yield f"data: {json.dumps(results[sent_idx], ensure_ascii=False)}\n\n"

                if task['status'] == 'done':
                    yield f"data: {json.dumps({'done': True, 'total_frames': task['total_frames']}, ensure_ascii=False)}\n\n"
                    break

                time.sleep(0.3)

        return Response(
            generate(),
            mimetype='text/event-stream',
            headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'},
        )

    @app.route('/uploads/<path:filename>')
    def serve_upload(filename):
        return send_from_directory(str(config.UPLOAD_DIR), filename)

    @app.route('/api/detect', methods=['POST'])
    def detect_frame():
        data = request.get_json()
        if not data or 'image' not in data:
            return jsonify({'error': '缺少 image 字段 (base64 JPEG)'}), 400

        try:
            img_bytes = base64.b64decode(data['image'])
            np_arr = np.frombuffer(img_bytes, np.uint8)
            frame = cv2.imdecode(np_arr, cv2.IMREAD_COLOR)
            if frame is None:
                return jsonify({'error': '图片解码失败'}), 400
        except Exception as e:
            return jsonify({'error': f'base64 解码失败: {e}'}), 400

        h, w = frame.shape[:2]
        IMGSZ = 192
        t0 = time.time()

        models = current_app.config['models']
        executor = current_app.config['infer_executor']

        try:
            f_traffic = executor.submit(models['traffic_light'], frame, imgsz=IMGSZ, half=True, verbose=False)
            f_obstacle = executor.submit(models['obstacle'], frame, imgsz=IMGSZ, half=True, verbose=False)
            f_blind = executor.submit(models['blind_path'], frame, imgsz=IMGSZ, half=True, verbose=False)

            r_traffic = f_traffic.result()
            r_obstacle = f_obstacle.result()
            r_blind = f_blind.result()
        except Exception as e:
            return jsonify({'error': f'推理失败: {e}'}), 500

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
                    t_labels.append(f"{models['traffic_light'].names.get(ci[i], '?')} {cf[i]:.2f}")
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
                o_labels.append(f"{models['obstacle'].names.get(ci[i], '?')} {cf[i]:.2f}")

        # --- Blind path ---
        all_contours = []
        if r_blind[0].masks is not None:
            for mask in r_blind[0].masks.data:
                all_contours.extend(contours_from_mask(mask, (h, w)))

        infer_ms = round((time.time() - t0) * 1000)

        return jsonify({
            'width': w,
            'height': h,
            'traffic': {'status': t_status, 'boxes': t_boxes, 'labels': t_labels},
            'obstacles': {'has_obstacle': has_obs, 'boxes': o_boxes, 'labels': o_labels},
            'tactile': {'contours': all_contours},
            'infer_ms': infer_ms,
        })

    @app.route('/api/advice', methods=['POST'])
    def get_advice():
        data = request.get_json()
        if not data or 'scenario' not in data:
            return jsonify({'error': '缺少 scenario 字段'}), 400
        advice = call_deepseek(data['scenario'])
        return jsonify({'advice': advice or ''})

    @app.route('/api/config', methods=['GET', 'POST'])
    def handle_config():
        if request.method == 'POST':
            data = request.get_json()
            if data and 'system_prompt' in data:
                config.system_prompt = data['system_prompt']
                return jsonify({'ok': True, 'system_prompt': config.system_prompt})
            return jsonify({'error': '缺少 system_prompt 字段'}), 400
        return jsonify({'system_prompt': config.system_prompt})

    # ---- Recording endpoints ----

    @app.route('/api/recordings', methods=['GET'])
    def list_recordings():
        limit = request.args.get('limit', 20, type=int)
        return jsonify(get_recordings(limit))

    @app.route('/api/recordings/<int:rec_id>', methods=['GET'])
    def get_recording_detail(rec_id):
        rec = get_recording(rec_id)
        if not rec:
            return jsonify({'error': '记录不存在'}), 404
        return jsonify(rec)

    @app.route('/api/recordings/<int:rec_id>/video', methods=['GET'])
    def serve_recording_video(rec_id):
        rec = get_recording(rec_id)
        if not rec or not rec.get('original_path'):
            return jsonify({'error': '视频不可用'}), 404
        orig_path = Path(rec['original_path'])
        return send_from_directory(str(orig_path.parent), orig_path.name)

    @app.route('/api/recordings/<int:rec_id>/frames', methods=['GET'])
    def serve_recording_frames(rec_id):
        rec = get_recording(rec_id)
        if not rec:
            return jsonify({'error': '记录不存在'}), 404
        frames = get_detection_frames(rec_id)
        return jsonify({
            'fps': rec.get('fps', 30),
            'total_frames': rec.get('total_frames', 0),
            'width': rec.get('width', 640),
            'height': rec.get('height', 480),
            'frames': [{'frame_index': f['frame_index'], 'result': f['result_json']} for f in frames],
        })

    @app.route('/api/recordings/<int:rec_id>', methods=['DELETE'])
    def delete_recording_route(rec_id):
        ok = delete_recording(rec_id)
        if not ok:
            return jsonify({'error': '记录不存在'}), 404
        return jsonify({'ok': True})

# -*- coding: utf-8 -*-
from ultralytics import YOLO
from .config import MODEL_DIR, OBSTACLE_CLASSES


def load_models():
    print('[模型] 加载中...')
    model_traffic = YOLO(str(MODEL_DIR / 'trafficlight.pt')).to('cuda')
    model_blind = YOLO(str(MODEL_DIR / 'yolo-seg.pt')).to('cuda')
    model_obstacle = YOLO(str(MODEL_DIR / 'yoloe-11l-seg.pt')).to('cuda')
    model_obstacle.set_classes(OBSTACLE_CLASSES)
    print('[模型] 加载完成')
    return model_traffic, model_blind, model_obstacle

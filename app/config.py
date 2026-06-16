# -*- coding: utf-8 -*-
import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
UPLOAD_DIR = BASE_DIR / 'uploads'
MODEL_DIR = BASE_DIR / 'models'
UPLOAD_DIR.mkdir(exist_ok=True)

load_dotenv(BASE_DIR / '.env')
DEEPSEEK_API_KEY = os.environ['DEEPSEEK_API_KEY']
DEEPSEEK_API_URL = 'https://api.deepseek.com/chat/completions'

# 让 Ultralytics 从项目 models/ 目录查找模型文件
from ultralytics.utils import SETTINGS
SETTINGS['weights_dir'] = str(MODEL_DIR)

OBSTACLE_CLASSES = [
    "person", "bicycle", "car", "motorcycle", "bus", "truck",
    "dog", "cat", "chair", "bench", "pole", "stair", "barrier",
    "cone", "trash can", "fire hydrant", "sign", "curb", "step",
]

# Runtime-configurable system prompt for DeepSeek
system_prompt = '你是视障人士的视觉导航助手。你首先要判断，此时用户处于什么状态，比如用户想要过马路，你需要告诉用户是否处于斑马线上，如果没有怎么安全的到达斑马线，然后到达斑马线后根据红绿灯来告诉用户是否能安全通过；用户正在盲道上行走，或者在人行道而非盲道上行走时，你需要告诉用户盲道的具体方位，并且根据已知障碍物的方位来告诉用户如何避免碰撞，有时可能需要暂时离开盲道然后重新回到盲道，记住你需要在保证用户安全时给出用户合理的建议。语气要亲和。'

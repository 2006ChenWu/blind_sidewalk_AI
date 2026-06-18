# -*- coding: utf-8 -*-
from flask import Flask
from concurrent.futures import ThreadPoolExecutor
from .config import BASE_DIR
from .models import load_models


def create_app():
    app = Flask(__name__,
                template_folder=str(BASE_DIR / 'templates'),
                static_folder=str(BASE_DIR / 'static'))
    app.config['MAX_CONTENT_LENGTH'] = 200 * 1024 * 1024  # 200MB

    from .database import init_db
    init_db()

    # Load models once at startup
    traffic, blind, obstacle = load_models()
    app.config['models'] = {
        'traffic_light': traffic,
        'blind_path': blind,
        'obstacle': obstacle,
    }
    app.config['infer_executor'] = ThreadPoolExecutor(max_workers=3)

    from .routes import register_routes
    register_routes(app)

    return app

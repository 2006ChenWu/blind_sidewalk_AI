# -*- coding: utf-8 -*-
from app import create_app

app = create_app()

if __name__ == '__main__':
    print('[启动] https://localhost:5000')
    app.run(host='0.0.0.0', port=5000, debug=True, threaded=True,
            ssl_context=('cert.pem', 'key.pem'))

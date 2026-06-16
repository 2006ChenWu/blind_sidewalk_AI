# -*- coding: utf-8 -*-
import requests
from . import config


def call_deepseek(scenario):
    headers = {
        'Authorization': f'Bearer {config.DEEPSEEK_API_KEY}',
        'Content-Type': 'application/json',
    }
    payload = {
        'model': 'deepseek-chat',
        'messages': [
            {'role': 'system', 'content': config.system_prompt},
            {'role': 'user', 'content': scenario},
        ],
        'max_tokens': 200,
    }
    print(f'[DeepSeek] 请求中...', flush=True)
    try:
        r = requests.post(config.DEEPSEEK_API_URL, headers=headers, json=payload, timeout=30)
        r.raise_for_status()
        data = r.json()
        content = data.get('choices', [{}])[0].get('message', {}).get('content', '')
        print(f'[DeepSeek] status={r.status_code}, content_len={len(content)}, body_keys={list(data.keys())}', flush=True)
        if not content and 'choices' in data and data['choices']:
            print(f'[DeepSeek] choice[0]={str(data["choices"][0])[:300]}', flush=True)
        return content
    except Exception as e:
        print(f'[DeepSeek] 异常: {e}', flush=True)
        return ''

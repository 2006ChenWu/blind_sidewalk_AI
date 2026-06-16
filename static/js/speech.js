/**
 * Web Speech API TTS — 中文语音朗读，按句子分段串行播报，避免 Chrome 长文本中断。
 */
let _ttsCancel = false;
let _ttsVoicesReady = false;

function speak(text) {
    if (!('speechSynthesis' in window)) {
        console.warn('[TTS] speechSynthesis 不可用');
        return;
    }
    console.log('[TTS] 准备播报:', text);

    // 取消之前的播报
    _ttsCancel = true;
    speechSynthesis.cancel();

    // 按中文标点拆成短句
    const chunks = text.split(/(?<=[。！？])/).filter(s => s.trim());
    if (!chunks.length) return;

    _ttsCancel = false;

    const speakChunk = (index) => {
        if (_ttsCancel || index >= chunks.length) return;

        const u = new SpeechSynthesisUtterance(chunks[index]);
        u.lang = 'zh-CN';
        u.rate = 0.95;
        u.volume = 1.0;

        const setVoice = () => {
            const voices = speechSynthesis.getVoices();
            const zh = voices.find(v => v.lang.startsWith('zh'));
            if (zh) u.voice = zh;
        };
        setVoice();

        u.onend = () => speakChunk(index + 1);
        u.onerror = (e) => {
            if (e.error !== 'canceled' && e.error !== 'interrupted') {
                console.warn('[TTS] 播放出错:', e.error);
                speakChunk(index + 1);
            }
        };

        speechSynthesis.speak(u);
    };

    speakChunk(0);
}

// 预热 voices
speechSynthesis.getVoices();
speechSynthesis.onvoiceschanged = () => { _ttsVoicesReady = true; };

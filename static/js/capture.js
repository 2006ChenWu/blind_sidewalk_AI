/**
 * Frame capture — grab a frame from <video> element, scale down, return base64 JPEG.
 */
const CAPTURE_MAX_W = 480;
const JPEG_QUALITY = 0.55;

function captureFrame(video) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const scale = vw > CAPTURE_MAX_W ? CAPTURE_MAX_W / vw : 1;
    const capW = Math.round(vw * scale);
    const capH = Math.round(vh * scale);

    const canvas = document.createElement('canvas');
    canvas.width = capW;
    canvas.height = capH;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, capW, capH);
    return canvas.toDataURL('image/jpeg', JPEG_QUALITY).split(',')[1];
}

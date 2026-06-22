# -*- coding: utf-8 -*-
import cv2
import numpy as np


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

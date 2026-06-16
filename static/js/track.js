/**
 * Simple IoU-based multi-object tracker for obstacle persistence across frames.
 */
function iou(boxA, boxB) {
    const x1 = Math.max(boxA[0], boxB[0]);
    const y1 = Math.max(boxA[1], boxB[1]);
    const x2 = Math.min(boxA[2], boxB[2]);
    const y2 = Math.min(boxA[3], boxB[3]);
    const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    const areaA = (boxA[2] - boxA[0]) * (boxA[3] - boxA[1]);
    const areaB = (boxB[2] - boxB[0]) * (boxB[3] - boxB[1]);
    return inter / (areaA + areaB - inter + 1e-6);
}

class ObjectTracker {
    constructor() {
        this.nextId = 1;
        this.tracks = new Map();       // id → {box, label, lastSeen, vy, firstSeen}
        this.maxAge = 800;             // ms before removing a lost track
        this.minHits = 2;              // min frames before reporting movement
    }

    update(detections) {
        const now = Date.now();
        const trackIds = [...this.tracks.keys()];
        const usedTracks = new Set();
        const usedDets = new Set();

        // Greedy IoU matching
        for (let di = 0; di < detections.length; di++) {
            let bestIoU = 0.25;
            let bestTrack = -1;
            for (const tid of trackIds) {
                if (usedTracks.has(tid)) continue;
                const i = iou(this.tracks.get(tid).box, detections[di].box);
                if (i > bestIoU) { bestIoU = i; bestTrack = tid; }
            }
            if (bestTrack >= 0) {
                usedTracks.add(bestTrack);
                usedDets.add(di);

                const t = this.tracks.get(bestTrack);
                const prevCy = (t.box[1] + t.box[3]) / 2;
                const newCy = (detections[di].box[1] + detections[di].box[3]) / 2;

                t.box = detections[di].box;
                t.label = detections[di].label;
                t.vy = newCy - prevCy;        // positive → moving down (closer in image = approaching)
                t.lastSeen = now;
                t.hits = (t.hits || 0) + 1;
            }
        }

        // New tracks for unmatched detections
        for (let i = 0; i < detections.length; i++) {
            if (!usedDets.has(i)) {
                this.tracks.set(this.nextId, {
                    box: detections[i].box,
                    label: detections[i].label,
                    lastSeen: now,
                    vy: 0,
                    hits: 1,
                });
                this.nextId++;
            }
        }

        // Remove stale tracks
        for (const [tid, t] of this.tracks) {
            if (now - t.lastSeen > this.maxAge) this.tracks.delete(tid);
        }

        // Build active output
        const active = [];
        for (const [id, t] of this.tracks) {
            if (now - t.lastSeen <= this.maxAge) {
                active.push({
                    id,
                    box: t.box,
                    label: t.label,
                    vy: t.vy,
                    established: t.hits >= this.minHits,
                });
            }
        }
        return active;
    }

    reset() {
        this.tracks.clear();
        this.nextId = 1;
    }
}

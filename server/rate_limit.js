const buckets = new Map();

export function allowRateLimit(key, limit, windowMs, now = Date.now()) {
    let bucket = buckets.get(key);
    if (!bucket && buckets.size >= 5000) {
        for (const [bucketKey, value] of buckets) {
            if (now - value.startedAt >= windowMs) {
                buckets.delete(bucketKey);
            }
        }
        if (buckets.size >= 5000) {
            return false;
        }
    }
    if (!bucket || now - bucket.startedAt >= windowMs) {
        bucket = { startedAt: now, count: 0 };
        buckets.set(key, bucket);
    }
    bucket.count++;

    if (buckets.size > 5000) {
        for (const [bucketKey, value] of buckets) {
            if (now - value.startedAt >= windowMs) {
                buckets.delete(bucketKey);
            }
        }
    }
    return bucket.count <= limit;
}

type Fields = Record<string, unknown>;
export type AccountRateLimitSnapshot = Fields & { rateLimits: Fields };

const defaultBucket = "codex";
const windows = ["primary", "secondary"] as const;
const asFields = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Fields : undefined;
const isFiniteNumber = (value: unknown) => typeof value === "number" && Number.isFinite(value);
const bucketOf = (value?: Fields) => typeof value?.limitId === "string" && value.limitId ? value.limitId : defaultBucket;

function availableFields(bucket: Fields): Fields {
  const fields: Fields = {};
  for (const key of ["limitName", "planType", "rateLimitReachedType"] as const) {
    if (typeof bucket[key] === "string") fields[key] = bucket[key];
  }
  const credits = asFields(bucket.credits);
  if (credits) fields.credits = credits;
  for (const slot of windows) {
    const window = asFields(bucket[slot]);
    if (!window || !isFiniteNumber(window.usedPercent)) continue;
    const update: Fields = { usedPercent: window.usedPercent };
    for (const key of ["windowDurationMins", "resetsAt"] as const) {
      if (isFiniteNumber(window[key])) update[key] = window[key];
    }
    fields[slot] = update;
  }
  return fields;
}

function mergeFields(previous: Fields | undefined, update: Fields): Fields {
  const merged = { ...previous, ...update };
  for (const slot of windows) {
    if (update[slot]) merged[slot] = { ...asFields(previous?.[slot]), ...asFields(update[slot]) };
  }
  return merged;
}

function applyUpdate(snapshot: AccountRateLimitSnapshot | null, id: string, update: Fields): AccountRateLimitSnapshot | null {
  const main = snapshot?.rateLimits;
  const isMain = id === bucketOf(main);
  if (!isMain && !snapshot) return null;
  const byId = asFields(snapshot?.rateLimitsByLimitId);
  const next = { ...mergeFields(isMain ? main : asFields(byId?.[id]), update), limitId: id };
  return {
    ...snapshot,
    rateLimits: isMain ? next : main ?? next,
    rateLimitsByLimitId: { ...byId, [id]: next }
  };
}

// Per bridge, never shared between profiles. Updates cover one bucket and may
// omit whole windows and metadata. No read is fired for a notification.
export class AccountRateLimitsFeed {
  private snapshot: AccountRateLimitSnapshot | null = null;
  private reading?: { updates: Map<string, Fields>; result: Promise<AccountRateLimitSnapshot | null> };

  observe(params: unknown): AccountRateLimitSnapshot | null {
    const bucket = asFields(asFields(params)?.rateLimits);
    if (!bucket) return null;
    const update = availableFields(bucket), id = bucketOf(bucket);
    if (!Object.keys(update).length) return null;
    const updates = this.reading?.updates;
    if (updates) updates.set(id, mergeFields(updates.get(id), update));
    this.snapshot = applyUpdate(this.snapshot, id, update);
    return this.snapshot;
  }

  read(load: () => Promise<unknown>): Promise<AccountRateLimitSnapshot | null> {
    if (this.reading) return this.reading.result;
    const updates = new Map<string, Fields>();
    const result = load().then(value => {
      const read = asFields(value), rateLimits = asFields(read?.rateLimits);
      if (!rateLimits) return this.snapshot;
      let snapshot: AccountRateLimitSnapshot = { ...read, rateLimits };
      // Fill in missing details from the read, without rolling back events
      // received while the request was in flight.
      for (const [id, fields] of updates) snapshot = applyUpdate(snapshot, id, fields) ?? snapshot;
      return this.snapshot = snapshot;
    }, error => {
      if (this.snapshot) return this.snapshot;
      throw error;
    }).finally(() => { this.reading = undefined; });
    this.reading = { updates, result };
    return result;
  }
}

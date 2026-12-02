// A batch keeps its owner even if the user switches chats. Only a correlated
// chat creation can rename the provisional draft while a file is being read.
export class DraftFileReads {
  private jobs = new Set<{ owner: string; done: Promise<void> }>();

  has(key: string) {
    for (const job of this.jobs) if (job.owner === key) return true;
    return false;
  }
  move(from: string, to: string) {
    for (const job of this.jobs) if (job.owner === from) job.owner = to;
  }
  run(key: string, read: (owner: () => string) => Promise<void>, idle: (key: string) => void) {
    const previous = [...this.jobs].filter(job => job.owner === key).map(job => job.done);
    const job = { owner: key, done: Promise.resolve() };
    this.jobs.add(job);
    job.done = Promise.allSettled(previous).then(() => read(() => job.owner)).finally(() => {
      this.jobs.delete(job);
      if (!this.has(job.owner)) idle(job.owner);
    });
  }
}

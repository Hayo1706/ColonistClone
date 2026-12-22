// Keeps one worker thread per core busy with games.
import { Worker } from "node:worker_threads";
import { join } from "node:path";
import type { GameJob, GameResult } from "./playGame";

// Given to games dropped from the queue before they started.
export class Cancelled extends Error {}

type Waiting = { job: GameJob; done: (result: GameResult) => void; fail: (error: Error) => void };

export class GamePool {
  private workers: Worker[] = [];
  private idle: Worker[] = [];
  private queue: Waiting[] = [];
  private running = new Map<Worker, Waiting>();

  constructor(readonly size: number) {
    for (let i = 0; i < size; i += 1) {
      // The bundled worker sits next to the bundled lab.
      const worker = new Worker(join(__dirname, "worker.cjs"));
      worker.on("message", (message: { result?: GameResult; error?: string }) => {
        const task = this.running.get(worker);
        this.running.delete(worker);
        this.idle.push(worker);
        if (task) {
          if (message.result) task.done(message.result);
          else task.fail(new Error(message.error));
        }
        this.pump();
      });
      worker.on("error", (error) => {
        this.running.get(worker)?.fail(error);
        this.running.delete(worker);
      });
      this.workers.push(worker);
      this.idle.push(worker);
    }
  }

  get busy() {
    return this.running.size + this.queue.length;
  }

  play(job: GameJob) {
    return new Promise<GameResult>((done, fail) => {
      this.queue.push({ job, done, fail });
      this.pump();
    });
  }

  // Drops games not started yet. Games already running finish and their results are ignored by the caller.
  clearQueue() {
    const dropped = this.queue;
    this.queue = [];
    for (const task of dropped) task.fail(new Cancelled());
  }

  close() {
    for (const worker of this.workers) void worker.terminate();
  }

  private pump() {
    while (this.idle.length && this.queue.length) {
      const worker = this.idle.pop()!;
      const task = this.queue.shift()!;
      this.running.set(worker, task);
      worker.postMessage(task.job);
    }
  }
}

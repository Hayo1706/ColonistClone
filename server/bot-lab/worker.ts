// A worker thread that plays the games the lab sends it.
import { parentPort } from "node:worker_threads";
import { playGame, type GameJob } from "./playGame";

parentPort!.on("message", (job: GameJob) => {
  try {
    parentPort!.postMessage({ result: playGame(job) });
  } catch (error) {
    parentPort!.postMessage({ id: job.id, error: String((error as Error)?.stack ?? error) });
  }
});

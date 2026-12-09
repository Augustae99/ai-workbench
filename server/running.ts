/**
 * In-flight task registry. Each dispatcher run owns one AbortController; the
 * HTTP cancel route aborts it, and runner subprocesses kill their process group.
 */
const controllers = new Map<string, AbortController>();

export function registerRun(sessionId: string): AbortController {
  const controller = new AbortController();
  controllers.set(sessionId, controller);
  return controller;
}

export function cancelRun(sessionId: string): boolean {
  const controller = controllers.get(sessionId);
  if (!controller) return false;
  controller.abort();
  return true;
}

export function cancelAllRuns(): number {
  let count = 0;
  for (const controller of controllers.values()) {
    if (!controller.signal.aborted) count += 1;
    controller.abort();
  }
  return count;
}

export function finishRun(sessionId: string): void {
  controllers.delete(sessionId);
}

export function isRunActive(sessionId: string): boolean {
  return controllers.has(sessionId);
}

export function abortError(): Error {
  const error = new Error("任务已取消");
  error.name = "AbortError";
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/** 现在有几件活真在做。 */
export function activeRunCount(): number {
  let count = 0;
  for (const controller of controllers.values()) if (!controller.signal.aborted) count += 1;
  return count;
}

/** 还没收尾的（包括已经叫停、正在把「停下了」记下来的）。 */
export function pendingRunCount(): number {
  return controllers.size;
}

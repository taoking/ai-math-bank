import { demoSleepTask } from './demo'
import { TaskQueue, type TaskQueueOptions } from './queue'
import { TaskTypeRegistry, type TaskDeps } from './types'

export {
  backoffDelay,
  TaskNotFoundError,
  TaskQueue,
  TaskStateError,
  type TaskQueueOptions
} from './queue'
export {
  TaskError,
  TaskTypeRegistry,
  type TaskDeps,
  type TaskRunContext,
  type TaskTypeDef
} from './types'

/**
 * Every task type of the app. A new kind of task (e.g. S3 "import:docx") adds
 * one `register(...)` line here.
 */
export function createDefaultTaskTypes(): TaskTypeRegistry {
  return new TaskTypeRegistry().register(demoSleepTask)
}

/**
 * Create the app's task queue with all task types (not started). Called once
 * in src/main/index.ts, which calls `start()` after the IPC handlers are
 * registered and `stop()` before closing the database. Handlers (and other
 * domains, to enqueue) get it as `ctx.tasks`; task bodies get `deps` in their
 * run context.
 */
export function createTaskQueue(deps: TaskDeps, options?: TaskQueueOptions): TaskQueue {
  return new TaskQueue(deps, createDefaultTaskTypes(), options)
}

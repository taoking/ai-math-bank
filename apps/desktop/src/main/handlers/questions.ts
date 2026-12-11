import type { QuestionsIpc } from '../../shared/ipc/questions'
import { IpcValidationError, noArgs, type DomainHandlers } from '../ipc/register'
import { QuestionService } from '../questions/service'
import { integer, parseQuestionCreate, parseQuestionList, parseQuestionUpdate } from '../questions/validate'
import type { HandlerContext } from './context'

function expectCount(raw: readonly unknown[], count: number): void {
  if (raw.length !== count) throw new IpcValidationError(`Expected ${count} arguments, got ${raw.length}`)
}

function parseId(raw: readonly unknown[]): [number] {
  expectCount(raw, 1)
  return [integer(raw[0], 'id')]
}

export function createQuestionsHandlers(ctx: HandlerContext): DomainHandlers<keyof QuestionsIpc> {
  const questions = new QuestionService(ctx.db)
  return {
    'questions:create': {
      parseArgs: (raw) => {
        expectCount(raw, 1)
        return [parseQuestionCreate(raw[0])]
      },
      handle: (input) => questions.create(input)
    },
    'questions:get': {
      parseArgs: parseId,
      handle: (id) => questions.get(id)
    },
    'questions:update': {
      parseArgs: (raw) => {
        expectCount(raw, 2)
        return [integer(raw[0], 'id'), parseQuestionUpdate(raw[1])]
      },
      handle: (id, input) => questions.update(id, input)
    },
    'questions:list': {
      parseArgs: (raw) => {
        if (raw.length > 1) throw new IpcValidationError('questions:list expects at most one query object')
        return [parseQuestionList(raw[0])]
      },
      handle: (query) => questions.list(query)
    },
    'questions:delete': {
      parseArgs: parseId,
      handle: (id) => questions.delete(id)
    },
    'questions:listVersions': {
      parseArgs: parseId,
      handle: (id) => questions.listVersions(id)
    },
    'questions:getVersion': {
      parseArgs: (raw) => {
        expectCount(raw, 2)
        return [integer(raw[0], 'id'), integer(raw[1], 'versionId')]
      },
      handle: (id, versionId) => questions.getVersion(id, versionId)
    },
    'questions:restoreVersion': {
      parseArgs: (raw) => {
        expectCount(raw, 3)
        return [integer(raw[0], 'id'), integer(raw[1], 'versionId'), integer(raw[2], 'expectedRevision')]
      },
      handle: (id, versionId, expectedRevision) => questions.restoreVersion(id, versionId, expectedRevision)
    },
    'questions:listTags': {
      parseArgs: noArgs,
      handle: () => questions.listTags()
    }
  }
}

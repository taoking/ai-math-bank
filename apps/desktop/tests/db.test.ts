import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DATA_SUBDIRS, DB_FILE_NAME, ensureDataDir } from '../src/main/dataDir'
import { openDatabase, withTransaction, type Database } from '../src/main/db/connection'
import { openAppDatabase } from '../src/main/db'
import {
  ForeignKeyRestoreError,
  getSchemaVersion,
  MigrationError,
  MigrationMismatchError,
  NewerSchemaError,
  runMigrations,
  type Migration
} from '../src/main/db/migrate'
import { MIGRATIONS, migrationsFromModules } from '../src/main/db/registry'
import { describeStartupError } from '../src/main/db/startupError'
import { createDbHandlers } from '../src/main/handlers/db'
import { createTaskQueue } from '../src/main/tasks'

let tmp: string
const open: Database[] = []

function track(db: Database): Database {
  open.push(db)
  return db
}

function tableNames(db: Database): string[] {
  return db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((r) => String((r as { name: string }).name))
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mathbank-db-'))
})

afterEach(() => {
  for (const db of open.splice(0)) if (db.isOpen) db.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('ensureDataDir', () => {
  it('creates the data dir and all subdirectories in a fresh location', () => {
    const dir = path.join(tmp, 'nested', 'data')
    ensureDataDir(dir)
    for (const sub of DATA_SUBDIRS) {
      expect(fs.statSync(path.join(dir, sub)).isDirectory()).toBe(true)
    }
    expect(DATA_SUBDIRS).toEqual(['sources', 'assets', 'exports', 'backups'])
  })

  it('keeps existing content and fills in missing subdirectories', () => {
    const dir = path.join(tmp, 'data')
    fs.mkdirSync(path.join(dir, 'sources', 'f1'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'sources', 'f1', 'a.docx'), 'original')
    ensureDataDir(dir)
    expect(fs.readFileSync(path.join(dir, 'sources', 'f1', 'a.docx'), 'utf8')).toBe('original')
    expect(fs.existsSync(path.join(dir, 'backups'))).toBe(true)
  })

  it('fails if the data dir path is a file', () => {
    const file = path.join(tmp, 'not-a-dir')
    fs.writeFileSync(file, 'x')
    expect(() => ensureDataDir(file)).toThrow()
  })
})

describe('openDatabase', () => {
  it('enables WAL and foreign keys', () => {
    const db = track(openDatabase(path.join(tmp, 'x.sqlite')))
    expect(db.prepare('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' })
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
    db.exec('CREATE TABLE p (id INTEGER PRIMARY KEY)')
    db.exec('CREATE TABLE c (p INTEGER NOT NULL REFERENCES p(id))')
    expect(() => db.exec('INSERT INTO c (p) VALUES (42)')).toThrow(/FOREIGN KEY/)
  })
})

describe('withTransaction', () => {
  it('commits on success and rolls back on error', () => {
    const db = track(openDatabase(':memory:'))
    db.exec('CREATE TABLE t (v INTEGER)')
    withTransaction(db, () => db.exec('INSERT INTO t VALUES (1)'))
    expect(() =>
      withTransaction(db, () => {
        db.exec('INSERT INTO t VALUES (2)')
        throw new Error('boom')
      })
    ).toThrow('boom')
    expect(db.prepare('SELECT v FROM t').all()).toEqual([{ v: 1 }])
    expect(db.isTransaction).toBe(false)
  })
})

describe('runMigrations', () => {
  const m = (version: number, name: string, sql: string): Migration => ({
    version,
    name,
    up: (db) => db.exec(sql)
  })

  it('applies pending migrations in order and records them', () => {
    const db = track(openDatabase(':memory:'))
    const result = runMigrations(db, [
      m(2, 'b', 'CREATE TABLE b (x)'),
      m(1, 'a', 'CREATE TABLE a (x)')
    ])
    expect(result).toEqual({ applied: [1, 2], schemaVersion: 2 })
    expect(tableNames(db)).toEqual(['a', 'b', 'schema_migrations'])
    const rows = db.prepare('SELECT version, name FROM schema_migrations ORDER BY version').all()
    expect(rows).toEqual([
      { version: 1, name: 'a' },
      { version: 2, name: 'b' }
    ])
  })

  it('does not re-run applied migrations', () => {
    const db = track(openDatabase(':memory:'))
    const up = vi.fn((d: Database) => d.exec('CREATE TABLE a (x)'))
    runMigrations(db, [{ version: 1, name: 'a', up }])
    expect(runMigrations(db, [{ version: 1, name: 'a', up }])).toEqual({
      applied: [],
      schemaVersion: 1
    })
    expect(up).toHaveBeenCalledTimes(1)
  })

  it('rolls back a failing migration, keeps earlier ones, stops there', () => {
    const db = track(openDatabase(':memory:'))
    const third = vi.fn()
    const migrations: Migration[] = [
      m(1, 'ok', 'CREATE TABLE ok (x)'),
      {
        version: 2,
        name: 'broken',
        up: (d) => {
          d.exec('CREATE TABLE half (x)')
          d.exec("INSERT INTO ok VALUES ('partial')")
          throw new Error('boom')
        }
      },
      { version: 3, name: 'later', up: third }
    ]
    let error: unknown
    try {
      runMigrations(db, migrations)
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(MigrationError)
    expect((error as MigrationError).version).toBe(2)
    expect((error as Error).message).toMatch(/Migration 2 \(broken\).*rolled back.*boom/)
    expect(tableNames(db)).toEqual(['ok', 'schema_migrations'])
    expect(db.prepare('SELECT count(*) AS n FROM ok').get()).toEqual({ n: 0 })
    expect(getSchemaVersion(db)).toBe(1)
    expect(third).not.toHaveBeenCalled()
    expect(db.isTransaction).toBe(false)
  })

  it('rolls back on invalid SQL', () => {
    const db = track(openDatabase(':memory:'))
    expect(() =>
      runMigrations(db, [m(1, 'bad', 'CREATE TABLE good (x); CREATE TABLEE oops (y);')])
    ).toThrow(MigrationError)
    expect(tableNames(db)).toEqual(['schema_migrations'])
    expect(getSchemaVersion(db)).toBe(0)
  })

  it('rolls back a migration that leaves foreign key violations', () => {
    const db = track(openDatabase(':memory:'))
    runMigrations(db, [m(1, 'p', 'CREATE TABLE p (id INTEGER PRIMARY KEY)')])
    // A rebuilt table with dangling references (FK checks are deferred to the check).
    const bad = m(
      2,
      'dangling',
      'PRAGMA defer_foreign_keys = ON; CREATE TABLE c (p INTEGER REFERENCES p(id)); INSERT INTO c VALUES (9);'
    )
    expect(() => runMigrations(db, [m(1, 'p', ''), bad])).toThrow(/foreign key/i)
    expect(tableNames(db)).not.toContain('c')
  })

  it('applies a lower version added later (parallel branches merged out of order)', () => {
    const db = track(openDatabase(':memory:'))
    runMigrations(db, [m(1, 'a', 'CREATE TABLE a (x)'), m(3, 'c', 'CREATE TABLE c (x)')])
    const result = runMigrations(db, [
      m(1, 'a', ''),
      m(2, 'b', 'CREATE TABLE b (x)'),
      m(3, 'c', '')
    ])
    expect(result).toEqual({ applied: [2], schemaVersion: 3 })
  })

  it('refuses a database written by a newer app', () => {
    const db = track(openDatabase(':memory:'))
    runMigrations(db, [m(1, 'a', 'CREATE TABLE a (x)'), m(2, 'b', 'CREATE TABLE b (x)')])
    expect(() => runMigrations(db, [m(1, 'a', '')])).toThrow(NewerSchemaError)
  })

  it('refuses a recorded version whose name differs (same number on two branches)', () => {
    const db = track(openDatabase(':memory:'))
    runMigrations(db, [m(1, 'a', 'CREATE TABLE a (x)'), m(2, 'tasks', 'CREATE TABLE t (x)')])
    const settings = vi.fn()
    expect(() =>
      runMigrations(db, [
        m(1, 'a', ''),
        { version: 2, name: 'settings', up: settings },
        m(3, 'c', 'CREATE TABLE c (x)')
      ])
    ).toThrow(MigrationMismatchError)
    expect(settings).not.toHaveBeenCalled()
    expect(tableNames(db)).not.toContain('c')
  })

  describe('rebuilding a referenced table', () => {
    const base: Migration[] = [
      m(
        1,
        'schema',
        `CREATE TABLE q (id INTEGER PRIMARY KEY, stem TEXT);
         CREATE TABLE ans (id INTEGER PRIMARY KEY,
                           q INTEGER NOT NULL REFERENCES q(id) ON DELETE CASCADE);
         INSERT INTO q VALUES (1, 'a'), (2, 'b');
         INSERT INTO ans VALUES (10, 1), (11, 2);`
      )
    ]
    // Standard SQLite table rebuild: create new -> copy -> drop old -> rename.
    const rebuild = (disableForeignKeys: boolean, extraSql = ''): Migration => ({
      version: 2,
      name: 'rebuild-q',
      disableForeignKeys,
      up: (db) =>
        db.exec(`CREATE TABLE q_new (id INTEGER PRIMARY KEY, stem TEXT NOT NULL DEFAULT '');
                 INSERT INTO q_new (id, stem) SELECT id, stem FROM q;
                 DROP TABLE q;
                 ALTER TABLE q_new RENAME TO q;
                 ${extraSql}`)
    })
    const fileDb = (): Database => track(openDatabase(path.join(tmp, 'fk.sqlite')))
    const fkOn = (db: Database): unknown => db.prepare('PRAGMA foreign_keys').get()

    it('with disableForeignKeys, child rows survive and enforcement is back on', () => {
      const db = fileDb()
      runMigrations(db, base)
      expect(runMigrations(db, [...base, rebuild(true)]).applied).toEqual([2])
      expect(db.prepare('SELECT id, q FROM ans ORDER BY id').all()).toEqual([
        { id: 10, q: 1 },
        { id: 11, q: 2 }
      ])
      expect(fkOn(db)).toEqual({ foreign_keys: 1 })
      // References still point at the rebuilt table and still cascade.
      expect(() => db.exec('INSERT INTO ans VALUES (12, 99)')).toThrow(/FOREIGN KEY/)
      db.exec('DELETE FROM q WHERE id = 1')
      expect(db.prepare('SELECT id FROM ans').all()).toEqual([{ id: 11 }])
    })

    it('without it, DROP TABLE cascades and deletes child rows (why the flag exists)', () => {
      const db = fileDb()
      runMigrations(db, base)
      runMigrations(db, [...base, rebuild(false)])
      expect(db.prepare('SELECT count(*) AS n FROM ans').get()).toEqual({ n: 0 })
    })

    it('rolls back on dangling references and still switches enforcement back on', () => {
      const db = fileDb()
      runMigrations(db, base)
      expect(() =>
        runMigrations(db, [...base, rebuild(true, 'DELETE FROM q WHERE id = 2;')])
      ).toThrow(/foreign key check failed/)
      expect(fkOn(db)).toEqual({ foreign_keys: 1 })
      expect(getSchemaVersion(db)).toBe(1)
      expect(tableNames(db)).not.toContain('q_new')
      expect(db.prepare('SELECT count(*) AS n FROM q').get()).toEqual({ n: 2 })
      expect(db.prepare('SELECT count(*) AS n FROM ans').get()).toEqual({ n: 2 })
    })

    it('switches enforcement back on when up() throws', () => {
      const db = fileDb()
      runMigrations(db, base)
      const broken: Migration = {
        version: 2,
        name: 'broken',
        disableForeignKeys: true,
        up: () => {
          throw new Error('boom')
        }
      }
      expect(() => runMigrations(db, [...base, broken])).toThrow(MigrationError)
      expect(fkOn(db)).toEqual({ foreign_keys: 1 })
    })

    // Make `PRAGMA foreign_keys = ON` fail (it practically never does outside a transaction).
    const breakRestore = (db: Database): void => {
      const exec = db.exec.bind(db)
      vi.spyOn(db, 'exec').mockImplementation((sql: string) => {
        if (sql === 'PRAGMA foreign_keys = ON') throw new Error('restore broke')
        exec(sql)
      })
    }

    it('keeps the original error when restoring enforcement also fails', () => {
      const db = fileDb()
      runMigrations(db, base)
      breakRestore(db)
      const broken: Migration = {
        version: 2,
        name: 'broken',
        disableForeignKeys: true,
        up: () => {
          throw new Error('boom')
        }
      }
      let error: unknown
      try {
        runMigrations(db, [...base, broken])
      } catch (err) {
        error = err
      }
      expect(error).toBeInstanceOf(MigrationError)
      expect((error as MigrationError).cause).toEqual(new Error('boom'))
      expect((error as MigrationError).message).toMatch(/boom.*restore broke/)
      expect((error as MigrationError).restoreError).toEqual(new Error('restore broke'))
      expect(getSchemaVersion(db)).toBe(1)
    })

    it('reports a committed migration whose restore failed as applied, not rolled back', () => {
      const db = fileDb()
      runMigrations(db, base)
      breakRestore(db)
      let error: unknown
      try {
        runMigrations(db, [...base, rebuild(true)])
      } catch (err) {
        error = err
      }
      expect(error).toBeInstanceOf(ForeignKeyRestoreError)
      expect(error).not.toBeInstanceOf(MigrationError)
      expect((error as Error).message).toMatch(/was applied/)
      expect(getSchemaVersion(db)).toBe(2)
    })
  })

  it('rejects duplicate or invalid versions before touching the database', () => {
    const db = track(openDatabase(':memory:'))
    expect(() => runMigrations(db, [m(1, 'a', ''), m(1, 'b', '')])).toThrow(/Duplicate/)
    expect(() => runMigrations(db, [m(0, 'zero', '')])).toThrow(/Invalid/)
    expect(tableNames(db)).toEqual([])
  })
})

describe('migration registry', () => {
  it('derives version and name from NNNN-name.ts file names', () => {
    const up = (): void => {}
    const list = migrationsFromModules({
      './migrations/0002-tasks.ts': { up },
      './migrations/0001-init.ts': { up }
    })
    expect(list.map((x) => [x.version, x.name])).toEqual([
      [1, 'init'],
      [2, 'tasks']
    ])
  })

  it('passes an exported disableForeignKeys flag through', () => {
    const up = (): void => {}
    const [plain, rebuild] = migrationsFromModules({
      './migrations/0001-init.ts': { up },
      './migrations/0002-rebuild.ts': { up, disableForeignKeys: true }
    })
    expect(plain?.disableForeignKeys).toBe(false)
    expect(rebuild?.disableForeignKeys).toBe(true)
  })

  it('rejects bad file names, missing up() and duplicate versions', () => {
    const up = (): void => {}
    expect(() => migrationsFromModules({ './migrations/2-x.ts': { up } })).toThrow(/NNNN-name/)
    expect(() =>
      migrationsFromModules({ './migrations/0001-x.ts': {} as unknown as { up: typeof up } })
    ).toThrow(/up\(db\)/)
    expect(() =>
      migrationsFromModules({
        './migrations/0002-tasks.ts': { up },
        './migrations/0002-settings.ts': { up }
      })
    ).toThrow(/Duplicate/)
  })

  it('app migrations start at 1 and include the init migration', () => {
    expect(MIGRATIONS[0]).toMatchObject({ version: 1, name: 'init' })
    const db = track(openDatabase(':memory:'))
    runMigrations(db, MIGRATIONS)
    expect(tableNames(db)).toContain('meta')
    expect(db.prepare("SELECT value FROM meta WHERE key = 'created_at'").get()).toBeTruthy()
  })
})

describe('openAppDatabase', () => {
  it('first start in a fresh directory creates the layout, the database and the schema', () => {
    const dir = path.join(tmp, 'fresh', 'data')
    const { db, migration } = openAppDatabase(dir)
    track(db)
    for (const sub of DATA_SUBDIRS) expect(fs.existsSync(path.join(dir, sub))).toBe(true)
    expect(fs.existsSync(path.join(dir, DB_FILE_NAME))).toBe(true)
    expect(migration.applied).toEqual(MIGRATIONS.map((x) => x.version))
    expect(migration.schemaVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]?.version)
  })

  it('second start on an existing directory applies nothing and keeps data', () => {
    const dir = path.join(tmp, 'data')
    const first = openAppDatabase(dir)
    first.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('probe', '题库 ∑ x²')
    const createdAt = first.db.prepare("SELECT value FROM meta WHERE key = 'created_at'").get()
    first.db.close()

    const second = openAppDatabase(dir)
    track(second.db)
    expect(second.migration.applied).toEqual([])
    expect(second.db.prepare("SELECT value FROM meta WHERE key = 'probe'").get()).toEqual({
      value: '题库 ∑ x²'
    })
    expect(second.db.prepare("SELECT value FROM meta WHERE key = 'created_at'").get()).toEqual(
      createdAt
    )
    const count = second.db.prepare('SELECT count(*) AS n FROM schema_migrations').get()
    expect(count).toEqual({ n: MIGRATIONS.length })
  })

  it('write -> close -> reopen keeps many rows (WAL checkpointed on close)', () => {
    const dir = path.join(tmp, 'data')
    const a = openAppDatabase(dir).db
    const insert = a.prepare('INSERT INTO meta (key, value) VALUES (?, ?)')
    withTransaction(a, () => {
      for (let i = 0; i < 500; i++) insert.run(`k${i}`, `v${i}`)
    })
    a.close()
    expect(fs.existsSync(path.join(dir, `${DB_FILE_NAME}-wal`))).toBe(false)

    const b = track(openAppDatabase(dir).db)
    expect(b.prepare("SELECT count(*) AS n FROM meta WHERE key LIKE 'k%'").get()).toEqual({
      n: 500
    })
    expect(b.prepare("SELECT value FROM meta WHERE key = 'k499'").get()).toEqual({ value: 'v499' })
  })

  it('reports a failed migration and leaves the database usable at the old version', () => {
    const dir = path.join(tmp, 'data')
    openAppDatabase(dir).db.close()
    const broken: Migration = {
      version: 999,
      name: 'broken',
      up: (d) => {
        d.exec('CREATE TABLE nope (x)')
        throw new Error('boom')
      }
    }
    expect(() => openAppDatabase(dir, [...MIGRATIONS, broken])).toThrow(MigrationError)
    const again = openAppDatabase(dir)
    track(again.db)
    expect(again.migration.applied).toEqual([])
    expect(tableNames(again.db)).not.toContain('nope')
  })
})

describe('db:status', () => {
  it('returns schema version, data dir, database path and size', async () => {
    const dir = path.join(tmp, 'data')
    const { db } = openAppDatabase(dir)
    track(db)
    const tasks = createTaskQueue({ db, dataDir: dir })
    const def = createDbHandlers({ appVersion: '0', platform: 'darwin', dataDir: dir, db, tasks })[
      'db:status'
    ]
    const status = await def.handle(...def.parseArgs([]))
    expect(status.schemaVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]?.version)
    expect(status.dataDir).toBe(dir)
    expect(status.dbFile).toBe(path.join(dir, DB_FILE_NAME))
    expect(status.dbSizeBytes).toBeGreaterThan(0)
    expect(() => def.parseArgs(['x'])).toThrow()
  })
})

describe('describeStartupError', () => {
  const dir = '/data/MathBank/data'

  it('explains known failures in Chinese and keeps data dir and original error', () => {
    const newer = describeStartupError(new NewerSchemaError([7]), dir)
    expect(newer).toMatch(/更新版本/)
    expect(newer).toContain(`数据目录：${dir}`)
    expect(newer).toContain('NewerSchemaError')

    expect(describeStartupError(new MigrationError(2, 'x', new Error('boom')), dir)).toMatch(
      /已撤销[\s\S]*boom/
    )
    const restore = describeStartupError(new ForeignKeyRestoreError(2, 'x', new Error('pragma')), dir)
    expect(restore).toMatch(/已升级[\s\S]*pragma/)
    expect(restore).not.toMatch(/已撤销/)
    const eperm = Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' })
    expect(describeStartupError(eperm, dir)).toMatch(/权限/)
    expect(describeStartupError('weird', dir)).toMatch(/打开题库时出错[\s\S]*weird/)
  })

  it('recognises a corrupt database file', () => {
    const file = path.join(tmp, 'bank.sqlite')
    fs.writeFileSync(file, 'not a database '.repeat(100))
    let error: unknown
    try {
      openDatabase(file)
    } catch (err) {
      error = err
    }
    expect(describeStartupError(error, dir)).toMatch(/已损坏[\s\S]*backups/)
  })
})

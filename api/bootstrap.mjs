import { createInterface } from 'node:readline/promises'
import { writeFile } from 'node:fs/promises'
import { passwordHash } from './worker.mjs'

const input = createInterface({ input: process.stdin })
const line = (await input[Symbol.asyncIterator]().next()).value
input.close()
const hash = await passwordHash(line)
await writeFile('bch-bootstrap.local.sql', "INSERT INTO accounts(username, club, password, version) VALUES ('bch', '*', '" + hash + "', '" + crypto.randomUUID() + "');\n", { flag: 'wx' })

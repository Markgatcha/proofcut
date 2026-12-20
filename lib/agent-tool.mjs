import { appendFileSync, readFileSync } from 'node:fs'
import { agentPreflight, agentRender, agentScan } from './openshell.mjs'
import { runFiles } from './run.mjs'

const run = runFiles(process.env.PROOFCUT_RUN)
const action = process.argv[2]
const args = JSON.parse(readFileSync(0, 'utf8'))
const started = new Date().toISOString()
try {
  let result
  if (action === 'preflight') result = await agentPreflight(run)
  else if (action === 'scan') result = agentScan(run)
  else if (action === 'render') result = agentRender(run, args)
  else throw new Error('Unknown tool')
  // Record completed calls at the tool boundary, independent of model narration.
  const call = { name: 'proofcut_' + action, started, finished: new Date().toISOString() }
  if (action === 'render') {
    call.maskIds = args.maskIds
    call.spotlight = args.spotlight
  }
  call.result = result
  appendFileSync(run.tools, JSON.stringify(call) + '\n', { mode: 0o600 })
  console.log(JSON.stringify(result))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
